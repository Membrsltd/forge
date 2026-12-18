"""
Real cheminformatics and molecular docking runner for Forge.

The Electron main process spawns this as a subprocess, sends one JSON request
on stdin, and reads one JSON reply on stdout. No long-lived state.

Commands:
  probe        - report which optional tools are available on this Python
  cheminfo     - RDKit descriptors + rules + alerts for a SMILES
  dock         - AutoDock Vina against a bundled or custom receptor

Nothing the model writes is ever eval'd. SMILES are validated by RDKit's own
parser, receptor_key is an allowlist, and custom receptor paths are resolved
and must sit inside a directory the caller passes in.
"""

import json
import os
import sys
import time
import tempfile
import traceback

# ------------------------------------------------------------------ probe

def probe():
    info = {"python": sys.executable, "version": sys.version.split()[0]}
    try:
        import rdkit
        info["rdkit"] = rdkit.__version__
    except Exception as e:
        info["rdkit_error"] = str(e)
    try:
        import openbabel  # type: ignore
        info["openbabel"] = openbabel.openbabel_version
    except Exception as e:
        try:
            from openbabel import pybel  # type: ignore
            info["openbabel"] = getattr(pybel, "__version__", "present")
        except Exception as e2:
            info["openbabel_error"] = f"{e}; {e2}"
    try:
        import vina
        info["vina"] = vina.__version__
    except Exception as e:
        info["vina_error"] = str(e)
    try:
        import sympy, scipy, numpy
        info["sympy"] = sympy.__version__
        info["scipy"] = scipy.__version__
        info["numpy"] = numpy.__version__
    except Exception as e:
        info["sympy_error"] = str(e)
    if "numpy" not in info:
        try:
            import numpy
            info["numpy"] = numpy.__version__
        except Exception:
            pass
    if "scipy" not in info:
        try:
            import scipy
            info["scipy"] = scipy.__version__
        except Exception:
            pass
    info["can_cheminfo"] = "rdkit" in info
    info["can_dock"] = all(k in info for k in ("rdkit", "openbabel", "vina"))
    info["can_circuit"] = "numpy" in info
    info["can_physics"] = all(k in info for k in ("sympy", "scipy"))
    info["can_dynamics"] = all(k in info for k in ("numpy", "scipy"))
    info["can_math"] = "sympy" in info
    info["can_stats"] = "scipy" in info
    info["can_business"] = "numpy" in info
    info["can_engineering"] = True
    try:
        import meeko  # type: ignore
        info["meeko"] = getattr(meeko, "__version__", "present")
    except ImportError:
        pass
    info["can_alphafold"] = all(k in info for k in ("rdkit","vina","meeko","openbabel"))
    info["can_materials"] = True  # curated table is bundled; always available
    info["can_circuit_ac_tran"] = "numpy" in info  # pure-Python AC + transient, no ngspice needed
    try:
        from circuit_ngspice import ngspice_available as _na
        info["can_ngspice"] = _na()
    except Exception: info["can_ngspice"] = False
    try:
        from boltz2 import boltz_available as _ba
        info["can_boltz2"] = _ba()
    except Exception: info["can_boltz2"] = False
    try:
        from rfdiffusion import rfdiffusion_available as _ra
        info["can_rfdiffusion"] = _ra()
    except Exception: info["can_rfdiffusion"] = False  # pure-Python, always on
    return info

# ------------------------------------------------------------- cheminfo

# Lipinski's rule of five (Adv. Drug Deliv. Rev. 1997) + Veber (J. Med. Chem. 2002)
# are standard cut-offs; the limits below are those papers.
LIPINSKI_LIMITS = dict(mw=500, logp=5, hbd=5, hba=10)
VEBER_LIMITS = dict(rotatable=10, psa=140)

def _lipinski_breaks(mw, logp, hbd, hba):
    breaks = []
    if mw is not None and mw > 500: breaks.append(f"Molecular weight {mw:.0f} is over 500 (Lipinski)")
    if logp is not None and logp > 5: breaks.append(f"logP {logp:.2f} is over 5 (Lipinski)")
    if hbd is not None and hbd > 5: breaks.append(f"{hbd} H-bond donors (Lipinski limit 5)")
    if hba is not None and hba > 10: breaks.append(f"{hba} H-bond acceptors (Lipinski limit 10)")
    return breaks

def _veber_breaks(rotb, psa):
    breaks = []
    if rotb is not None and rotb > 10: breaks.append(f"{rotb} rotatable bonds (Veber limit 10)")
    if psa is not None and psa > 140: breaks.append(f"Polar surface area {psa:.0f} Å² is over 140 (Veber)")
    return breaks

def cheminfo(args):
    from rdkit import Chem, RDLogger
    from rdkit.Chem import AllChem, Descriptors, Crippen, Lipinski, QED
    from rdkit.Chem import rdMolDescriptors
    from rdkit.Chem import FilterCatalog
    RDLogger.DisableLog("rdApp.*")

    smiles = args.get("smiles")
    if not isinstance(smiles, str) or not smiles.strip():
        return {"error": "No SMILES provided."}
    smiles = smiles.strip()[:300]
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return {"error": f"RDKit could not read that SMILES: {smiles!r}"}
    canonical = Chem.MolToSmiles(mol)

    mw = Descriptors.MolWt(mol)
    logp = Crippen.MolLogP(mol)
    hbd = Lipinski.NumHDonors(mol)
    hba = Lipinski.NumHAcceptors(mol)
    tpsa = rdMolDescriptors.CalcTPSA(mol)
    rotb = Lipinski.NumRotatableBonds(mol)
    heavy = mol.GetNumHeavyAtoms()
    arom = sum(1 for a in mol.GetAromaticAtoms())
    qed = QED.qed(mol)

    # PAINS filter (Pan Assay INterference) - compounds that trip up many assays.
    alerts = []
    for catalog_name in ("PAINS", "BRENK", "NIH"):
        params = FilterCatalog.FilterCatalogParams()
        params.AddCatalog(getattr(FilterCatalog.FilterCatalogParams.FilterCatalogs, catalog_name))
        catalog = FilterCatalog.FilterCatalog(params)
        for entry in catalog.GetMatches(mol):
            alerts.append({"catalog": catalog_name, "name": entry.GetDescription()[:120]})

    # Rough BBB estimate (Clark 1999): logBB ~ -0.0148*PSA + 0.152*logP + 0.139
    log_bb = -0.0148 * tpsa + 0.152 * logp + 0.139
    bbb_crosses = log_bb > -1.0  # standard threshold

    return {
        "smiles_in": smiles,
        "smiles_canonical": canonical,
        "molecular_weight": round(mw, 2),
        "logp_crippen": round(logp, 2),
        "h_bond_donors": hbd,
        "h_bond_acceptors": hba,
        "polar_surface_area": round(tpsa, 1),
        "rotatable_bonds": rotb,
        "heavy_atoms": heavy,
        "aromatic_atoms": arom,
        "qed_drug_likeness": round(qed, 3),
        "lipinski_breaks": _lipinski_breaks(mw, logp, hbd, hba),
        "veber_breaks": _veber_breaks(rotb, tpsa),
        "structural_alerts": alerts[:12],
        "predicted_log_bb": round(log_bb, 2),
        "likely_crosses_blood_brain_barrier": bbb_crosses,
    }

# ------------------------------------------------------------ docking

def _prepare_ligand_pdbqt(smiles, out_path):
    """SMILES → 3D → PDBQT via openbabel (pybel). Deterministic with a fixed seed."""
    from openbabel import pybel
    mol = pybel.readstring("smi", smiles)
    mol.addh()
    mol.make3D(forcefield="mmff94", steps=100)
    mol.write("pdbqt", out_path, overwrite=True)

def dock(args):
    smiles = args.get("smiles")
    receptor_key = args.get("receptor_key") or "cox2"
    receptors_dir = args.get("receptors_dir")
    if not isinstance(smiles, str) or not smiles.strip():
        return {"error": "No SMILES provided."}
    smiles = smiles.strip()[:300]
    if not isinstance(receptors_dir, str) or not os.path.isdir(receptors_dir):
        return {"error": "receptors_dir is missing or not a directory."}
    # Allowlist: receptor_key must be a direct child of receptors_dir, and only [a-z0-9_]+
    if not receptor_key.replace("_", "").isalnum() or receptor_key != receptor_key.lower():
        return {"error": f"Invalid receptor_key: {receptor_key!r}"}
    site_dir = os.path.realpath(os.path.join(receptors_dir, receptor_key))
    if os.path.commonpath([site_dir, os.path.realpath(receptors_dir)]) != os.path.realpath(receptors_dir):
        return {"error": "receptor_key escapes receptors_dir"}
    site_file = os.path.join(site_dir, "site.json")
    receptor_file = os.path.join(site_dir, "receptor.pdbqt")
    if not os.path.exists(site_file) or not os.path.exists(receptor_file):
        return {"error": f"No receptor files found for {receptor_key!r}"}
    with open(site_file) as f:
        site = json.load(f)

    # Validate SMILES before touching Vina
    from rdkit import Chem
    if Chem.MolFromSmiles(smiles) is None:
        return {"error": f"RDKit could not read that SMILES: {smiles!r}"}

    exhaust = int(args.get("exhaustiveness") or 8)
    exhaust = max(1, min(exhaust, 32))
    n_poses = max(1, min(int(args.get("n_poses") or 5), 10))

    with tempfile.TemporaryDirectory() as tmp:
        lig = os.path.join(tmp, "ligand.pdbqt")
        _prepare_ligand_pdbqt(smiles, lig)
        from vina import Vina
        v = Vina(sf_name="vina", cpu=min(os.cpu_count() or 2, 4), seed=42, verbosity=0)
        v.set_receptor(receptor_file)
        v.set_ligand_from_file(lig)
        v.compute_vina_maps(center=list(site["box_center"]), box_size=list(site["box_size"]))
        t0 = time.time()
        v.dock(exhaustiveness=exhaust, n_poses=n_poses)
        elapsed = round(time.time() - t0, 1)
        energies = v.energies(n_poses=n_poses)
        poses = [{"affinity_kcal_per_mol": round(float(row[0]), 2)} for row in energies]

    reference = None
    ref_smiles = site.get("reference_ligand_smiles")
    if ref_smiles and args.get("include_reference", True):
        with tempfile.TemporaryDirectory() as tmp:
            lig = os.path.join(tmp, "ref.pdbqt")
            _prepare_ligand_pdbqt(ref_smiles, lig)
            from vina import Vina
            v2 = Vina(sf_name="vina", cpu=min(os.cpu_count() or 2, 4), seed=42, verbosity=0)
            v2.set_receptor(receptor_file)
            v2.set_ligand_from_file(lig)
            v2.compute_vina_maps(center=list(site["box_center"]), box_size=list(site["box_size"]))
            v2.dock(exhaustiveness=exhaust, n_poses=1)
            reference = {
                "name": site.get("reference_ligand"),
                "smiles": ref_smiles,
                "best_affinity_kcal_per_mol": round(float(v2.energies(n_poses=1)[0][0]), 2),
            }

    return {
        "target": {
            "key": receptor_key,
            "label": site.get("label"),
            "uniprot": site.get("uniprot"),
            "pdb": site.get("pdb"),
            "description": site.get("description"),
            # How well docking against this particular receptor has been shown
            # to rank molecules of known potency. Absent for a receptor that
            # has not been measured, which is different from one that ranks
            # badly, and the two must not be presented alike.
            "ranking_accuracy": site.get("ranking_accuracy"),
        },
        "smiles": smiles,
        "poses": poses,
        "best_affinity_kcal_per_mol": poses[0]["affinity_kcal_per_mol"] if poses else None,
        "exhaustiveness": exhaust,
        "seconds": elapsed,
        "reference": reference,
    }

def _circuit(args):
    from circuit import solve_dc, CircuitError
    try:
        return solve_dc(args.get("components"))
    except CircuitError as e:
        return {"error": str(e)}

def _physics(args):
    import os as _os; _os.environ.setdefault("MPLBACKEND", "Agg")
    from physics_check import check
    return check(args)

def _math_solve(args):
    from math_check import math_solve
    return math_solve(args)

def _math_calc(args):
    from math_check import math_calc
    return math_calc(args)

def _math_conjecture(args):
    from math_check import math_conjecture
    return math_conjecture(args)

def _math_discover(args):
    from math_check import math_discover
    return math_discover(args)

def _stats_power(args):
    from math_check import stats_power
    return stats_power(args)

def _stats_distribution(args):
    from math_check import stats_distribution
    return stats_distribution(args)

def _market(args):
    from business_calc import monte_carlo_tam
    return monte_carlo_tam(args)

def _unit_econ(args):
    from business_calc import unit_economics
    return unit_economics(args)

def _beam(args):
    from engineering import beam_bending
    return beam_bending(args)

def _column(args):
    from engineering import column_buckling
    return column_buckling(args)

def _circuit_ngspice(args):
    from circuit_ngspice import run_ngspice
    return run_ngspice(args)

def _circuit_ngspice_available(args):
    from circuit_ngspice import ngspice_available
    return {"available": ngspice_available()}

def _uniprot_sequence(args):
    from prep_alphafold import uniprot_sequence
    return uniprot_sequence(args)

def _boltz2_weights_status(args):
    from boltz2 import weights_status
    return weights_status(args)

def _boltz2_download_weights(args):
    from boltz2 import download_weights
    return download_weights(args)

def _circuit_dynamic(args):
    from circuit_dynamic import analyse_dynamic
    return analyse_dynamic(args)

def _gpu_detect(args):
    from gpu_detect import gpu_report
    return gpu_report(args)

def _boltz2(args):
    from boltz2 import run_boltz2
    return run_boltz2(args)

def _rfdiffusion(args):
    from rfdiffusion import run_rfdiffusion
    return run_rfdiffusion(args)

def _material_lookup(args):
    from materials import material_lookup
    return material_lookup(args)

def _material_list(args):
    from materials import material_list
    return material_list(args)

def _conduction(args):
    from engineering import heat_transfer_conduction
    return heat_transfer_conduction(args)

def _dynamics(args):
    from dynamics import simulate_dynamics
    return simulate_dynamics(args)

def _prep_alphafold(args):
    from prep_alphafold import prep_alphafold_receptor
    return prep_alphafold_receptor(args)

def _dock_alphafold(args):
    """Dock a SMILES against an AlphaFold-predicted receptor.

    args: {"smiles": "...", "target": "P37231 or gene name", "label": "optional"}
    Prepares the receptor (cached per UniProt accession), then runs Vina against it.
    """
    from prep_alphafold import prep_alphafold_receptor
    smiles = str(args.get("smiles") or "").strip()
    target = str(args.get("target") or "").strip()
    if not smiles or not target:
        return {"error": "need both smiles and target (UniProt accession or protein name)"}
    prep = prep_alphafold_receptor({"target": target, "label": args.get("label")})
    if prep.get("error"):
        return {"error": prep["error"]}
    # Reuse the same dock() function the runner already has; it takes a receptor_key
    # that maps to a bundled site, so we bypass that lookup by supplying the paths directly.
    site = prep["site"]
    receptor_path = prep["pdbqt_path"]
    # Call Vina directly with the path we have.
    try:
        from runner import _run_vina_dock  # same-file helper
    except ImportError:
        pass
    try:
        from vina import Vina  # type: ignore
        from rdkit import Chem  # type: ignore
        from rdkit.Chem import AllChem  # type: ignore
    except ImportError:
        return {"error": "RDKit / vina not installed"}
    import tempfile, os
    try:
        from meeko import MoleculePreparation, PDBQTWriterLegacy  # type: ignore
    except ImportError:
        return {"error": "meeko not installed"}
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return {"error": f"Could not parse SMILES: {smiles!r}"}
    mol = Chem.AddHs(mol)
    AllChem.EmbedMolecule(mol, AllChem.ETKDGv3())
    try:
        AllChem.MMFFOptimizeMolecule(mol, maxIters=200)
    except Exception:
        pass
    with tempfile.NamedTemporaryFile(mode="w", suffix=".pdbqt", delete=False) as tmp:
        prep_ligand = MoleculePreparation()
        setups = prep_ligand.prepare(mol)
        pdbqt_text = PDBQTWriterLegacy.write_string(setups[0])[0]
        tmp.write(pdbqt_text)
        ligand_path = tmp.name
    try:
        v = Vina(sf_name="vina")
        v.set_receptor(receptor_path)
        v.set_ligand_from_file(ligand_path)
        box_c = site["box_center"]; box_s = site["box_size"]
        v.compute_vina_maps(center=box_c, box_size=box_s)
        v.dock(exhaustiveness=8, n_poses=5)
        energies = v.energies(n_poses=5)
        best = float(energies[0][0])
        poses = [{"affinityKcalPerMol": float(row[0])} for row in energies]
    except Exception as e:
        return {"error": f"Vina docking failed: {e}"}
    finally:
        try: os.unlink(ligand_path)
        except Exception: pass
    return {
        "target": {"key": prep["key"], "label": prep["label"], "uniprot": site["uniprot"], "pdb": "alphafold-predicted", "description": site["description"]},
        "smiles": smiles,
        "bestAffinity": round(best, 2),
        "poses": poses,
        "exhaustiveness": 8,
        "seconds": 0,
    }

def generate_analogues(args):
    """Build new molecules from the fragments of measured actives.

    BRICS breaks each active at bonds that are actually formable in a
    laboratory and reassembles the pieces, so what comes out is at least
    synthesisable in principle rather than a graph that happens to parse.

    Two filters do the real work, and without them this is worse than
    useless. A pharmacophore the caller supplies must survive, because a
    reassembly that drops the group the parents act through is not an analogue
    of anything however well it scores; and drug-likeness alone selects for
    small dull molecules - optimising QED on coxib fragments returns biaryls
    of 250 daltons that have lost the heterocyclic core entirely and would
    score beautifully while doing nothing.

    Nothing here predicts activity, and the reply says so on every molecule.
    These are proposals to synthesise and test, which is the only thing a
    structure without an assay behind it can honestly be.
    """
    from rdkit import Chem, RDLogger, DataStructs
    from rdkit.Chem import BRICS, Descriptors, Crippen, Lipinski, QED
    from rdkit.Chem import rdFingerprintGenerator
    RDLogger.DisableLog("rdApp.*")

    seeds = args.get("seeds")
    if not isinstance(seeds, list) or not seeds:
        return {"error": "No seed molecules provided."}
    seeds = [str(s).strip()[:300] for s in seeds[:60] if isinstance(s, str) and s.strip()]
    parents = [Chem.MolFromSmiles(s) for s in seeds]
    parents = [m for m in parents if m is not None]
    if not parents:
        return {"error": "No seed molecule could be read."}
    # Drop fragments. ChEMBL files measurements against whatever was in the
    # assay, and among the most potent entries for COX-2 is a molecule of five
    # heavy atoms. One of those among the seeds drags the shared core to
    # nothing, and a core of nothing is no constraint at all.
    LEAD_LIKE_ATOMS = 15
    sized = [m for m in parents if m.GetNumHeavyAtoms() >= LEAD_LIKE_ATOMS]
    dropped = len(parents) - len(sized)
    parents = sized
    if not parents:
        return {"error": "Every seed was too small to be a lead; nothing to build from."}


    # A list, because a pharmacophore is several features at once and one
    # pattern is not enough. Asking only for the coxib aryl sulfone returned
    # terphenyls: the sulfone was there, the central heterocycle the two rings
    # hang from was gone, and not one of them was a COX-2 inhibitor.
    #
    # With none given, it is derived from what the seeds share. Whatever every
    # measured molecule has in common is the best available guess at the part
    # that matters, and it needs no table of families to be written by hand:
    # on three COX-2 inhibitors this recovers the indole, the aryl sulfone and
    # the phenyl, and on a pair of kinase inhibitors their own scaffold.
    patterns = args.get("pharmacophore")
    derived = None
    used_seeds = len(parents)
    if not patterns and len(parents) > 1:
        from rdkit.Chem import rdFMCS

        def _shared(molecules):
            return rdFMCS.FindMCS(
                molecules,
                timeout=20,
                ringMatchesRingOnly=True,
                completeRingsOnly=True,
                atomCompare=rdFMCS.AtomCompare.CompareElements,
                bondCompare=rdFMCS.BondCompare.CompareOrderExact,
            )

        # More seeds is not monotonically better, which is the opposite of what
        # the effort levels assumed. The shared part shrinks as molecules are
        # added to share it, and past a point it vanishes: three COX-2 seeds
        # share 24 atoms, six share 11, and eleven share none at all, at which
        # point the highest effort level produced nothing whatsoever.
        #
        # So the seeds are taken in order of potency and the longest prefix
        # that still shares a meaningful part is used. Dropping the least
        # potent first is the right way round: it keeps the molecules the
        # search most wants to resemble.
        MEANINGFUL_CORE_ATOMS = 8
        while len(parents) > 2:
            trial = _shared(parents)
            if not trial.canceled and trial.numAtoms >= MEANINGFUL_CORE_ATOMS:
                break
            parents = parents[:-1]
        used_seeds = len(parents)

        found = _shared(parents)
        # A core too small to mean anything is refused rather than used. An
        # empty SMARTS is falsy, so without this the build simply proceeded
        # with no constraint - the exact failure the constraint exists to
        # prevent, arrived at silently. Eight diverse seeds produced a core of
        # nought atoms, which would have generated drug-like molecules bearing
        # no relation to the target.
        if found.canceled or found.numAtoms < MEANINGFUL_CORE_ATOMS:
            return {
                "molecules": [],
                "fragments": 0,
                "assembled": 0,
                "seeds": used_seeds,
                "seeds_dropped_as_fragments": dropped,
                "pharmacophore_features_required": 0,
                "pharmacophore_derived": None,
                "note": (
                    "These molecules share too little to build from: the largest part common to all "
                    "of them is %d atoms, below the %d needed for a constraint to mean anything. "
                    "Generating without one would return drug-like molecules with no relation to the "
                    "target, so nothing was generated."
                    % (found.numAtoms, MEANINGFUL_CORE_ATOMS)
                ),
            }

        if found.smartsString and not found.canceled:
            patterns = [found.smartsString]
            derived = {
                "atoms": found.numAtoms,
                "bonds": found.numBonds,
                "smarts": found.smartsString,
                # How much freedom the generator had, said plainly. A core
                # nearly as large as the seeds themselves means the products
                # are close analogues and little else was possible; a small
                # one means the scaffold itself was open to change. Either is
                # legitimate and they are not the same result.
                "share_of_smallest_seed": round(
                    found.numAtoms / min(m.GetNumHeavyAtoms() for m in parents), 3
                ),
            }
    if isinstance(patterns, str):
        patterns = [patterns]
    required = []
    if isinstance(patterns, list):
        for raw in patterns[:6]:
            if not isinstance(raw, str) or not raw.strip():
                continue
            parsed = Chem.MolFromSmarts(raw.strip()[:300])
            if parsed is None:
                return {"error": "A pharmacophore pattern could not be read as SMARTS: " + raw.strip()[:80]}
            required.append(parsed)

    limit = args.get("limit")
    limit = limit if isinstance(limit, int) and 1 <= limit <= 300 else 10
    min_similarity = args.get("minSimilarity")
    min_similarity = min_similarity if isinstance(min_similarity, (int, float)) and 0 <= min_similarity <= 1 else 0.4

    gen = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)
    parent_fps = [gen.GetFingerprint(m) for m in parents]
    # Canonical, so a reassembly of a seed is recognised as the seed. This
    # catches identity only: a regioisomer canonicalises differently and is a
    # different molecule, which is why novelty is not claimed here at all.
    known = set(Chem.MolToSmiles(m) for m in parents)

    # CReM, when a fragment database is there to mutate against.
    #
    # BRICS takes a molecule apart at formable bonds and puts the same pieces
    # back together, so the pieces are all it can ever use. CReM swaps a
    # fragment for another seen in the same chemical context across ChEMBL,
    # which is a far larger vocabulary and is how a medicinal chemist thinks.
    #
    # Measured on six COX-2 actives here: BRICS gave 3001 molecules carrying
    # 137 new ring systems, 0.046 per molecule, in 19.7 seconds. CReM at
    # radius 3 gave 2116 molecules carrying 957, 0.452 per molecule — ten times
    # the scaffold novelty — in 2.1 seconds.
    #
    # It reaches further and that costs confidence: median similarity to a seed
    # falls from 0.62 to 0.34, which is at the edge of where any similarity
    # argues for shared activity at all. The applicability check downstream is
    # what keeps that honest, by refusing to predict where nothing measured is
    # near.
    crem_db = args.get("cremDb")
    crem_radius = args.get("cremRadius")
    crem_radius = crem_radius if isinstance(crem_radius, int) and 1 <= crem_radius <= 3 else 3
    products, method = [], "brics"
    if isinstance(crem_db, str) and crem_db.strip() and os.path.exists(crem_db):
        try:
            from crem.crem import mutate_mol
            for parent in parents:
                products += list(
                    mutate_mol(parent, db_name=crem_db, radius=crem_radius, max_replacements=limit * 20)
                )
            method = "crem"
        except Exception as exc:
            # A database that cannot be read is not a reason to produce
            # nothing; BRICS below still works on the seeds themselves.
            products, method = [], "brics"
            crem_error = str(exc)[:200]

    fragments = set()
    for m in parents:
        fragments |= BRICS.BRICSDecompose(m)
    # Sorted, because `fragments` is a set and Python randomises the iteration
    # order of one between processes. That, not the reagent shuffle, was the
    # real reason two runs on identical seeds disagreed: the fragments went in
    # in a different order every time. Seeding the shuffle alone did not fix
    # it, which is how the set got looked at.
    pieces = [Chem.MolFromSmiles(f) for f in sorted(fragments)]
    pieces = [m for m in pieces if m is not None]
    if not pieces:
        return {"error": "The seed molecules could not be broken into fragments."}

    out, examined = [], 0
    seen = set()

    def _candidate_stream():
        """CReM's products when it ran, otherwise BRICS assemblies."""
        if products:
            for smi in products:
                mol = Chem.MolFromSmiles(smi)
                if mol is not None:
                    yield mol
        else:
            for product in BRICS.BRICSBuild(pieces, maxDepth=3):
                yield product
    # BRICSBuild shuffles its reagents through the standard library's random
    # module, so without seeding it the same seeds give a different answer
    # every run. Every other figure this lab reports replays; a generator that
    # did not was quietly the exception. Asking for 50 molecules returned 17
    # and asking for 400 returned 10, from the same seeds, which is how it was
    # noticed.
    import random
    random.seed(20_240_601)

    for product in _candidate_stream():
        examined += 1
        if examined > 40000 or len(out) >= limit:
            break
        try:
            product.UpdatePropertyCache(strict=False)
            Chem.SanitizeMol(product)
            smiles = Chem.MolToSmiles(product)
        except Exception:
            continue
        if smiles in known or smiles in seen:
            continue
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            continue
        # Every feature, not any of them — but only for BRICS.
        #
        # BRICS reassembles blindly, so without the shared core it returns
        # molecules that dropped whatever made the parents work. CReM swaps a
        # fragment for one seen in the same context, so the surrounding
        # chemistry is preserved by construction, and demanding the full shared
        # core on top of that discards the scaffold novelty it exists to find.
        if method == "brics" and any(not mol.HasSubstructMatch(pattern) for pattern in required):
            continue
        weight = Descriptors.MolWt(mol)
        logp = Crippen.MolLogP(mol)
        if not (250 <= weight <= 550) or logp > 5:
            continue
        if Lipinski.NumHDonors(mol) > 5 or Lipinski.NumHAcceptors(mol) > 10:
            continue
        similarity = max(
            DataStructs.TanimotoSimilarity(gen.GetFingerprint(mol), fp) for fp in parent_fps
        )
        if similarity < min_similarity:
            continue
        seen.add(smiles)
        out.append({
            "smiles": smiles,
            "molecular_weight": round(weight, 2),
            "logp_crippen": round(logp, 2),
            "qed_drug_likeness": round(QED.qed(mol), 3),
            "similarity_to_nearest_seed": round(similarity, 3),
            # Said on every molecule, because the number above is a shape
            # comparison and shape is not activity.
            "activity": "not measured: this molecule was assembled here and has never been tested",
        })

    out.sort(key=lambda r: -r["similarity_to_nearest_seed"])
    return {
        "molecules": out,
        "fragments": len(fragments),
        "assembled": examined,
        "seeds": used_seeds,
        "seeds_dropped_as_fragments": dropped,
        "method": method,
        "crem_radius": crem_radius if method == "crem" else None,
        "pharmacophore_features_required": 0 if method == "crem" else len(required),
        "pharmacophore_derived": derived,
        "note": (
            (
                "Built by swapping fragments for others seen in the same chemical context across "
                "ChEMBL, at radius %d. " % crem_radius
                if method == "crem"
                else "Assembled from fragments of the seed molecules. "
            )
            + "None has been synthesised or "
            "assayed, and the similarity figure compares shape, not activity."
            + (
                ""
                if derived is None or method == "crem"
                else " The part every seed shares was kept: %d atoms, %d%% of the smallest seed."
                % (derived["atoms"], round(derived["share_of_smallest_seed"] * 100))
            )
        ),
    }

def similarity_benchmark(args):
    """Measure how well shape similarity ranks potency, for one target.

    The lab shows a similarity figure beside every molecule it assembles, and
    a reader has no way of knowing what it is worth. This measures that, from
    the target's own published data: rank every measured molecule by similarity
    to the most potent one, rank them by measured potency, and correlate.

    It exists because the alternative was tested and lost. A 3D conformer
    overlay (O3A) was built first on the assumption that shape in three
    dimensions must beat a 2D fingerprint, and over 119 measured COX-2
    inhibitors spanning pChEMBL 6.0 to 10.7 it scored rho 0.37 against the
    fingerprint's 0.43 - worse, for conformer generation and alignment on every
    molecule. An earlier run on potent molecules alone gave 0.14, which was the
    narrow range of that set rather than the method, and is why the range is
    reported here.

    Whatever comes back, it is reported rather than hidden. A rho near 0.4 is a
    weak ranking signal, and saying so beside the number is the difference
    between a figure a chemist can weigh and a figure that misleads.
    """
    from rdkit import Chem, RDLogger, DataStructs
    from rdkit.Chem import rdFingerprintGenerator
    RDLogger.DisableLog("rdApp.*")
    import statistics

    measured = args.get("measured")
    if not isinstance(measured, list) or len(measured) < 10:
        return {"error": "At least ten measured molecules are needed to measure a ranking."}

    pairs = []
    for row in measured[:1500]:
        if not isinstance(row, dict): continue
        smiles, potency = row.get("smiles"), row.get("pchembl")
        if not isinstance(smiles, str) or not isinstance(potency, (int, float)): continue
        mol = Chem.MolFromSmiles(smiles.strip()[:300])
        if mol is None: continue
        pairs.append((mol, float(potency)))
    if len(pairs) < 10:
        return {"error": "Fewer than ten of the molecules could be read."}

    pairs.sort(key=lambda p: -p[1])
    gen = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)
    reference, reference_potency = pairs[0]
    reffp = gen.GetFingerprint(reference)

    sims, potencies = [], []
    for mol, potency in pairs[1:]:
        sims.append(DataStructs.TanimotoSimilarity(gen.GetFingerprint(mol), reffp))
        potencies.append(potency)

    def _ranks(values):
        order = sorted(range(len(values)), key=lambda i: values[i])
        out = [0] * len(values)
        for rank, index in enumerate(order):
            out[index] = rank
        return out

    a, b = _ranks(sims), _ranks(potencies)
    mean_a, mean_b = statistics.mean(a), statistics.mean(b)
    numerator = sum((a[i] - mean_a) * (b[i] - mean_b) for i in range(len(a)))
    denominator = (
        sum((x - mean_a) ** 2 for x in a) * sum((y - mean_b) ** 2 for y in b)
    ) ** 0.5
    rho = numerator / denominator if denominator else float("nan")

    return {
        "spearman_rho": round(rho, 3) if rho == rho else None,
        "molecules": len(sims),
        "potency_range": [round(min(potencies), 2), round(max(potencies), 2)],
        "reference_pchembl": round(reference_potency, 2),
        "method": "Tanimoto on Morgan fingerprints, radius 2, 2048 bits, against the most potent measured molecule",
        # A reader should not have to know what a rho of 0.4 means.
        "strength": (
            "no usable ranking signal" if not (rho == rho) or abs(rho) < 0.2
            else "weak" if abs(rho) < 0.5
            else "moderate" if abs(rho) < 0.7
            else "strong"
        ),
    }

def activity_model(args):
    """Predict potency from the target's own measurements, and say how badly.

    Read-across: a molecule is predicted as the similarity-weighted mean of
    its nearest measured neighbours. Standard practice, and the only kind of
    prediction defensible here, because its error can be measured rather than
    assumed.

    Every figure it reports about itself comes from leave-one-out validation
    against the measurements, including the comparison that decides whether
    the model is worth anything at all: a model that cannot beat predicting
    the average of the training set is not a model. On 210 measured COX-2
    inhibitors spanning pChEMBL 5.96 to 10.70 the average scores RMSE 1.391
    and five neighbours scores 1.094, a fifth better. One neighbour scores
    1.373, which is barely better than the average and is why k is chosen here
    rather than assumed.

    Two honesty obligations this carries.

    An RMSE of 1.09 in log units is a factor of twelve in IC50. That is triage,
    not precision, and the reply says so in words rather than leaving a reader
    to convert.

    And a prediction outside the applicability domain is refused, not
    extrapolated. A molecule whose nearest measured neighbour is remote has no
    evidence behind its number, however confidently the arithmetic produces
    one.
    """
    import math
    import numpy as np
    from rdkit import Chem, RDLogger, DataStructs
    from rdkit.Chem import rdFingerprintGenerator
    RDLogger.DisableLog("rdApp.*")

    measured = args.get("measured")
    if not isinstance(measured, list) or len(measured) < 20:
        return {"error": "At least twenty measured molecules are needed to validate a prediction."}

    gen = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)
    fps, potency = [], []
    seen = set()
    for row in measured[:3000]:
        if not isinstance(row, dict): continue
        smiles, value = row.get("smiles"), row.get("pchembl")
        if not isinstance(smiles, str) or not isinstance(value, (int, float)): continue
        smiles = smiles.strip()[:300]
        if smiles in seen: continue
        mol = Chem.MolFromSmiles(smiles)
        if mol is None: continue
        seen.add(smiles); fps.append(gen.GetFingerprint(mol)); potency.append(float(value))
    if len(fps) < 20:
        return {"error": "Fewer than twenty of the molecules could be read."}

    y = np.array(potency)
    n = len(fps)
    similarity = np.zeros((n, n))
    for i in range(n):
        similarity[i] = DataStructs.BulkTanimotoSimilarity(fps[i], fps)

    def _predict_from(weights, values, k):
        order = np.argsort(weights)[-k:]
        w = np.clip(weights[order], 1e-9, None)
        return float(np.sum(w * values[order]) / np.sum(w))

    def _leave_one_out(k):
        out = np.zeros(n)
        for i in range(n):
            w = similarity[i].copy(); w[i] = -1.0
            out[i] = _predict_from(w, y, k)
        return out

    rmse = lambda pred: float(np.sqrt(np.mean((pred - y) ** 2)))
    # Predicting the mean scores the standard deviation of y, by definition.
    # Both are reported, because an RMSE means nothing without the spread it is
    # set against: the same 1.09 is a third of the variance explained on a
    # spread of 1.39 and nothing at all on a spread of 1.10, and sampling
    # across a wide potency band inflates the spread and so flatters the model.
    baseline = rmse(np.full(n, y.mean()))
    spread = float(np.std(y))

    CANDIDATE_K = [k for k in (1, 3, 5, 10) if k < n]

    # The honest error, with the neighbour count chosen inside the loop.
    #
    # Picking k by leave-one-out and reporting that same leave-one-out error is
    # selection and evaluation on one set of numbers, and it flatters the
    # result: on 105 COX-2 molecules it read 1.270 where the honest figure was
    # 1.375.
    #
    # Done as ten folds rather than leave-one-out inside leave-one-out, which
    # was cubic and so was skipped above 150 molecules — meaning the kindest
    # numbers were precisely the ones never checked. Ten folds is quadratic and
    # runs at every size the lab uses.
    def _nested_error():
        folds = min(10, n)
        order = np.arange(n)
        out = np.zeros(n)
        for fold in range(folds):
            test = order[fold::folds]
            train = np.setdiff1d(order, test)
            if train.size <= 2:
                out[test] = y[train].mean() if train.size else y.mean()
                continue
            # Choose k on the training part alone.
            best, chosen = None, CANDIDATE_K[0]
            for k in CANDIDATE_K:
                if k >= train.size: continue
                preds = np.empty(train.size)
                for idx, i in enumerate(train):
                    w = similarity[i][train].copy()
                    w[idx] = -1.0
                    preds[idx] = _predict_from(w, y[train], k)
                err = float(np.sqrt(np.mean((preds - y[train]) ** 2)))
                if best is None or err < best:
                    best, chosen = err, k
            for i in test:
                out[i] = _predict_from(similarity[i][train], y[train], chosen)
        return out

    nested_rmse = float(rmse(_nested_error()))

    scored = []
    for k in CANDIDATE_K:
        pred = _leave_one_out(k)
        scored.append((rmse(pred), k, pred))
    scored.sort()
    best_rmse, best_k, best_pred = scored[0]
    if baseline <= 0 or best_rmse >= baseline:
        return {
            "usable": False,
            "reason": "no better than predicting the average of the measurements, so it predicts nothing",
            "rmse": round(best_rmse, 3),
            "baseline_rmse": round(baseline, 3),
            "molecules": n,
        }

    mae = float(np.mean(np.abs(best_pred - y)))

    # Distribution-free intervals, from the held-out errors themselves.
    #
    # A point estimate with an invented plus-or-minus is worse than no interval
    # at all. This makes no assumption about the shape of the error: the
    # quantile of the absolute held-out errors is the half-width, and the
    # guarantee holds whatever the distribution. The index is ceil((n+1)(1-a)),
    # and where that exceeds the number of errors there is no finite interval
    # at that confidence and the lab says so rather than inventing one.
    absolute = np.sort(np.abs(best_pred - y))
    intervals = {}
    for confidence in (0.80, 0.90, 0.95):
        index = math.ceil((len(absolute) + 1) * confidence)
        intervals[str(int(confidence * 100))] = (
            round(float(absolute[index - 1]), 3) if index <= len(absolute) else None
        )

    pearson = float(np.corrcoef(best_pred, y)[0, 1]) if n > 2 else float("nan")
    # Where the evidence runs out: the weakest neighbour distance the training
    # set itself tolerates, taken as the floor a query must clear.
    nearest = np.array([np.max(np.delete(similarity[i], i)) for i in range(n)])
    floor = float(np.percentile(nearest, 5))

    predictions = []
    for raw in (args.get("queries") or [])[:200]:
        if not isinstance(raw, str) or not raw.strip(): continue
        mol = Chem.MolFromSmiles(raw.strip()[:300])
        if mol is None:
            predictions.append({"smiles": raw, "predicted": None,
                                "reason": "not measured: the structure could not be read"})
            continue
        w = np.array(DataStructs.BulkTanimotoSimilarity(gen.GetFingerprint(mol), fps))
        closest = float(np.max(w))
        if closest < floor:
            predictions.append({
                "smiles": raw, "predicted": None, "nearest_neighbour": round(closest, 3),
                "reason": ("not measured: nothing measured for this target is close enough to it "
                           "(nearest %.2f, below the %.2f this model's own evidence supports)" % (closest, floor)),
            })
            continue
        predictions.append({
            "smiles": raw,
            "predicted_pchembl": round(_predict_from(w, y, best_k), 2),
            "nearest_neighbour": round(closest, 3),
        })

    # Public IC50 collected across laboratories carries about 0.68 log units of
    # noise (Kalliokoski 2013), and with noise in both the training and the
    # held-out label the floor on any honest error is roughly that times root
    # two. An error below the floor is not a better model; it is a model
    # scoring itself on molecules it has effectively already seen, which on
    # ChEMBL means analogue series and repeated citations of one measurement.
    # Kramer 2012, verbatim: models that yield errors smaller than the
    # experimental uncertainty are necessarily overtrained.
    NOISE_FLOOR = 0.68 * (2 ** 0.5)
    suspicious = nested_rmse < NOISE_FLOOR

    return {
        "usable": True,
        "method": "similarity-weighted read-across over Morgan fingerprints, radius 2",
        "noise_floor": round(NOISE_FLOOR, 3),
        "below_noise_floor": suspicious,
        "overtraining_warning": (
            "This error is below the measurement noise of public IC50 data, which means the "
            "held-out molecules were not really held out: ChEMBL is full of analogue series and "
            "of one measurement cited many times. Treat the figure as a lower bound, not an "
            "accuracy."
            if suspicious
            else None
        ),
        "neighbours": best_k,
        "molecules": n,
        "rmse": round(nested_rmse if nested_rmse is not None else best_rmse, 3),
        "rmse_optimistic": round(best_rmse, 3),
        "rmse_is_optimistic": nested_rmse is None,
        "spread_of_measurements": round(spread, 3),
        "interval_half_widths": intervals,
        "mae": round(mae, 3),
        "pearson": round(pearson, 3) if pearson == pearson else None,
        "baseline_rmse": round(baseline, 3),
        "better_than_mean_percent": round(100 * (1 - best_rmse / baseline), 1),
        "potency_range": [round(float(y.min()), 2), round(float(y.max()), 2)],
        "applicability_floor": round(floor, 3),
        "accuracy_in_words": (
            "predictions land within about a factor of %d on IC50, which is triage rather than precision"
            % round(10 ** best_rmse)
        ),
        "predictions": predictions,
    }

def molecule_svg(args):
    """Draw a molecule, and the part of it that changed.

    The lab has had every structure it works on as a SMILES string all along
    and never showed one. A chemist reading "COc1ccc(-c2[nH]c3ccccc3c2..." is
    doing in their head what RDKit does in a millisecond, and a reader who is
    not a chemist gets nothing from it at all.

    Given a parent, the atoms that differ are highlighted: the maximum common
    substructure is what the two share, so anything outside it is what the
    swap actually did. That turns a wall of text into a picture of the change.
    """
    from rdkit import Chem, RDLogger
    from rdkit.Chem import rdFMCS
    from rdkit.Chem.Draw import rdMolDraw2D
    RDLogger.DisableLog("rdApp.*")

    # A batch, because a run has dozens of molecules and a subprocess apiece
    # would cost more than the drawing. One call, one interpreter start.
    batch = args.get("molecules")
    if isinstance(batch, list):
        out = []
        for entry in batch[:200]:
            if not isinstance(entry, dict):
                continue
            one = molecule_svg(
                {
                    "smiles": entry.get("smiles"),
                    "parent": entry.get("parent"),
                    "width": args.get("width"),
                    "height": args.get("height"),
                }
            )
            out.append({"smiles": entry.get("smiles"), **one})
        return {"molecules": out}

    smiles = args.get("smiles")
    if not isinstance(smiles, str) or not smiles.strip():
        return {"error": "No SMILES provided."}
    mol = Chem.MolFromSmiles(smiles.strip()[:300])
    if mol is None:
        return {"error": "That SMILES could not be read."}

    width = args.get("width")
    height = args.get("height")
    width = width if isinstance(width, int) and 80 <= width <= 900 else 260
    height = height if isinstance(height, int) and 60 <= height <= 900 else 170

    highlight = []
    parent_smiles = args.get("parent")
    if isinstance(parent_smiles, str) and parent_smiles.strip():
        parent = Chem.MolFromSmiles(parent_smiles.strip()[:300])
        if parent is not None:
            shared = rdFMCS.FindMCS([mol, parent], timeout=5, ringMatchesRingOnly=True)
            if shared.smartsString and not shared.canceled:
                pattern = Chem.MolFromSmarts(shared.smartsString)
                match = mol.GetSubstructMatch(pattern) if pattern is not None else ()
                # What is not shared is what changed.
                highlight = [a.GetIdx() for a in mol.GetAtoms() if a.GetIdx() not in set(match)]

    drawer = rdMolDraw2D.MolDraw2DSVG(width, height)
    options = drawer.drawOptions()
    # Drawn for a dark panel, here rather than in CSS: the toolkit writes its
    # colours into inline style attributes, which a stylesheet cannot
    # sensibly override, and black bonds on a dark background were all but
    # invisible. Carbon goes near-white and the heteroatoms are lifted to
    # match, keeping the convention a chemist reads by — nitrogen blue,
    # oxygen red, sulfur yellow — at a brightness that survives the dark.
    options.setBackgroundColour((0, 0, 0, 0))
    options.clearBackground = False
    options.setAtomPalette(
        {
            -1: (0.88, 0.90, 0.94),   # carbon and anything unlisted
            7: (0.45, 0.65, 1.00),    # nitrogen
            8: (1.00, 0.45, 0.45),    # oxygen
            16: (1.00, 0.82, 0.35),   # sulfur
            9: (0.55, 0.95, 0.65),    # fluorine
            17: (0.55, 0.95, 0.65),   # chlorine
        }
    )
    options.bondLineWidth = 1
    rdMolDraw2D.PrepareAndDrawMolecule(
        drawer,
        mol,
        highlightAtoms=highlight,
        highlightAtomColors={i: (0.17, 0.45, 0.50) for i in highlight} if highlight else None,
    )
    drawer.FinishDrawing()
    return {
        "svg": drawer.GetDrawingText(),
        "atoms": mol.GetNumHeavyAtoms(),
        "changed_atoms": len(highlight),
    }

COMMANDS = {
    "probe": lambda a: probe(), "cheminfo": cheminfo, "dock": dock,
    "generate_analogues": generate_analogues,
    "similarity_benchmark": similarity_benchmark,
    "activity_model": activity_model,
    "molecule_svg": molecule_svg,
    "circuit": _circuit, "physics_check": _physics,
    "math_solve": _math_solve, "math_calc": _math_calc, "math_conjecture": _math_conjecture, "math_discover": _math_discover,
    "stats_power": _stats_power, "stats_distribution": _stats_distribution,
    "market_size": _market, "unit_economics": _unit_econ,
    "beam_bending": _beam, "column_buckling": _column, "heat_conduction": _conduction,
    "dynamics": _dynamics,
    "prep_alphafold": _prep_alphafold,
    "dock_alphafold": _dock_alphafold,
    "material_lookup": _material_lookup,
    "circuit_ngspice": _circuit_ngspice,
    "circuit_ngspice_available": _circuit_ngspice_available,
    "circuit_dynamic": _circuit_dynamic,
    "uniprot_sequence": _uniprot_sequence,
    "boltz2_weights_status": _boltz2_weights_status,
    "boltz2_download_weights": _boltz2_download_weights,
    "gpu_detect": _gpu_detect,
    "boltz2": _boltz2,
    "rfdiffusion": _rfdiffusion,
    "material_list": _material_list,
}

def main():
    try:
        data = json.loads(sys.stdin.read() or "{}")
    except Exception as e:
        print(json.dumps({"error": f"bad JSON on stdin: {e}"}))
        return
    cmd = data.get("command")
    args = data.get("args") or {}
    handler = COMMANDS.get(cmd)
    if handler is None:
        print(json.dumps({"error": f"unknown command: {cmd}"}))
        return
    try:
        result = handler(args)
    except Exception as e:
        result = {"error": str(e), "traceback": traceback.format_exc().splitlines()[-5:]}
    print(json.dumps(result))

if __name__ == "__main__":
    main()
