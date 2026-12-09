"""Prepare a Vina receptor on demand from AlphaFold DB.

Forge calls this when the AI names a protein target that isn't one of the 5
bundled receptors. We hit the EMBL-EBI AlphaFold prediction API, download the
latest PDB, convert it to PDBQT via Open Babel's pybel, compute a docking box
that covers the whole monomer, and write everything to a per-session cache
directory so it isn't re-downloaded next time.

Flow:
    1. If the AI gives a UniProt accession (P37231), use it directly.
    2. If it gives a free-text name (PPAR gamma, SCN1A), resolve it through
       UniProt's own REST search, taking the top reviewed human hit.
    3. Query AlphaFold's /api/prediction/<accession> for the latest pdbUrl.
    4. Download the PDB (with a sensible User-Agent — AlphaFold's CDN refuses
       Python's default).
    5. pybel-convert to PDBQT, add hydrogens, compute Gasteiger charges.
    6. Centre the docking box on the protein centroid, size it to cover the
       whole monomer (capped at 40 A per axis).

Returns {"key": "...", "pdbqt_path": "...", "site_json": {...}} so the Vina
runner can swallow it the same way as the bundled receptors.
"""

from typing import Any, Dict, Optional
import hashlib
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request


UA = "Forge research tool (universal invention simulator)"
CACHE_ROOT = pathlib.Path(os.environ.get("FORGE_AF_CACHE") or (pathlib.Path.home() / ".cache" / "forge" / "alphafold"))


def _fetch_json(url: str, timeout: int = 20) -> Optional[Any]:
    try:
        request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except (urllib.error.URLError, urllib.error.HTTPError, json.JSONDecodeError, TimeoutError):
        return None


def _fetch_bytes(url: str, dest: pathlib.Path, timeout: int = 30) -> bool:
    try:
        request = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            dest.write_bytes(response.read())
        return True
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
        return False


_ACCESSION_RE = re.compile(r"^[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9]([A-Z][A-Z0-9]{2}[0-9]){1,2}$", re.IGNORECASE)


def _looks_like_uniprot(text: str) -> bool:
    return bool(_ACCESSION_RE.match(text.strip()))


def _resolve_name_to_uniprot(name: str) -> Optional[Dict[str, str]]:
    """Try to find a reviewed human UniProt entry for a free-text protein name.

    Tries three search strategies in order of precision:
      1. Gene name exact match (gene:PPARG) — works for "PPARG", "SCN1A"
      2. Protein name phrase match — works for "PPAR gamma"
      3. Plain full-text — last resort
    Picks the first hit under 800 residues (pybel + Vina choke on huge proteins).
    """
    query_name = name.strip().replace('"', "")
    if not query_name or len(query_name) > 80:
        return None

    # Guess gene symbol if the input looks like one (all-caps alnum under 10 chars)
    maybe_gene = re.fullmatch(r"[A-Za-z0-9]{2,10}", query_name)
    attempts = []
    if maybe_gene:
        attempts.append(f'gene_exact:{query_name.upper()}')
    attempts.append(f'protein_name:"{query_name}"')
    attempts.append(query_name)

    for attempt in attempts:
        url = (
            "https://rest.uniprot.org/uniprotkb/search?"
            f"query={urllib.request.quote(attempt)}+AND+reviewed:true+AND+organism_id:9606"
            "&fields=accession,id,protein_name,organism_name,length&format=json&size=5"
        )
        data = _fetch_json(url)
        if not data or not data.get("results"):
            continue
        for hit in data["results"]:
            length = (hit.get("sequence") or {}).get("length")
            # UniProt includes length in a separate field; fetch via dedicated metadata call if absent
            if not length:
                try:
                    length = _fetch_json(f"https://rest.uniprot.org/uniprotkb/{hit['primaryAccession']}.json")
                    length = (length or {}).get("sequence", {}).get("length")
                except Exception:
                    pass
            if length and length > 800:
                continue
            try:
                return {
                    "accession": hit["primaryAccession"],
                    "id": hit.get("uniProtkbId", ""),
                    "label": (hit.get("proteinDescription", {}).get("recommendedName", {}).get("fullName", {}) or {}).get("value", query_name),
                }
            except (KeyError, TypeError):
                continue
    return None


def _parse_pdb_coords(pdb_path: pathlib.Path) -> Optional[Dict[str, float]]:
    """Scan ATOM records, return box_center and box_size covering the whole monomer."""
    xs, ys, zs = [], [], []
    try:
        for line in pdb_path.read_text().splitlines():
            if line.startswith("ATOM") and len(line) >= 54:
                try:
                    xs.append(float(line[30:38])); ys.append(float(line[38:46])); zs.append(float(line[46:54]))
                except ValueError:
                    continue
    except Exception:
        return None
    if not xs:
        return None
    def _range(samples):
        # Centre on the centroid; size box to cover the protein's extent but cap at
        # 28 Å per axis (22000 Å³ total) so Vina's grid stays tractable. For very
        # small proteins we floor at 20 Å to leave room for the ligand.
        return (min(samples) + max(samples)) / 2.0, min(28.0, max(max(samples) - min(samples), 20.0) + 4.0)
    cx, sx = _range(xs); cy, sy = _range(ys); cz, sz = _range(zs)
    return {"box_center": [round(cx, 2), round(cy, 2), round(cz, 2)], "box_size": [round(sx, 1), round(sy, 1), round(sz, 1)]}


def uniprot_sequence(args: Dict[str, Any]) -> Dict[str, Any]:
    """Resolve a target to its amino-acid sequence.

    Boltz-2 takes a sequence rather than a structure, so the deep-learning
    affinity lab needs this where the docking lab needs a PDBQT. Accepts the
    same inputs as the receptor prep: an accession, a gene symbol, or a name.
    """
    target = str(args.get("target") or "").strip()
    if not target:
        return {"error": "target required"}

    if _looks_like_uniprot(target):
        accession = target.upper()
        label = accession
    else:
        resolved = _resolve_name_to_uniprot(target)
        if not resolved:
            return {"error": f"Could not resolve '{target}' to a UniProt accession"}
        accession = resolved["accession"]
        label = resolved["label"]

    cached = CACHE_ROOT / accession / "sequence.json"
    if cached.exists():
        try:
            return json.loads(cached.read_text())
        except json.JSONDecodeError:
            pass

    entry = _fetch_json(f"https://rest.uniprot.org/uniprotkb/{accession}.json")
    if not entry:
        return {"error": f"Could not fetch UniProt entry {accession}"}
    sequence = ((entry.get("sequence") or {}).get("value") or "").strip()
    if not sequence:
        return {"error": f"UniProt entry {accession} has no sequence"}

    description = (
        (entry.get("proteinDescription", {}).get("recommendedName", {}) or {}).get("fullName", {}) or {}
    ).get("value", label)
    result = {
        "uniprot": accession,
        "label": description or label,
        "sequence": sequence,
        "length": len(sequence),
        "organism": (entry.get("organism") or {}).get("scientificName", ""),
    }
    try:
        (CACHE_ROOT / accession).mkdir(parents=True, exist_ok=True)
        cached.write_text(json.dumps(result))
    except OSError:
        pass  # a read-only cache is not a reason to fail the lookup
    return result


def prep_alphafold_receptor(args: Dict[str, Any]) -> Dict[str, Any]:
    """Main entry point.

    args: {"target": "P37231" | "PPAR gamma" | "SCN1A", "label": "optional display label"}
    returns: {"key": "...", "label": "...", "pdbqt_path": "...", "site": {...}} or {"error": "..."}
    """
    target = str(args.get("target") or "").strip()
    if not target:
        return {"error": "target required (UniProt accession or protein name)"}

    if _looks_like_uniprot(target):
        accession = target.upper()
        label = str(args.get("label") or accession)
    else:
        resolved = _resolve_name_to_uniprot(target)
        if not resolved:
            return {"error": f"Could not resolve '{target}' to a UniProt accession"}
        accession = resolved["accession"]
        label = str(args.get("label") or resolved["label"])

    CACHE_ROOT.mkdir(parents=True, exist_ok=True)
    per_target_dir = CACHE_ROOT / accession
    per_target_dir.mkdir(exist_ok=True)
    site_path = per_target_dir / "site.json"
    pdbqt_path = per_target_dir / "receptor.pdbqt"

    if site_path.exists() and pdbqt_path.exists():
        site = json.loads(site_path.read_text())
        return {"key": accession.lower(), "label": site.get("label", label), "pdbqt_path": str(pdbqt_path), "site": site, "cached": True}

    prediction = _fetch_json(f"https://alphafold.ebi.ac.uk/api/prediction/{accession}")
    if not prediction:
        return {"error": f"No AlphaFold prediction for {accession}"}
    entry = prediction[0] if isinstance(prediction, list) else prediction
    pdb_url = entry.get("pdbUrl")
    organism = entry.get("organismScientificName", "")
    description = entry.get("uniprotDescription", "")
    if not pdb_url:
        return {"error": f"AlphaFold prediction for {accession} has no pdbUrl"}

    pdb_path = per_target_dir / "model.pdb"
    if not _fetch_bytes(pdb_url, pdb_path):
        return {"error": f"Could not download AlphaFold PDB from {pdb_url}"}

    box = _parse_pdb_coords(pdb_path)
    if not box:
        return {"error": "Downloaded PDB had no ATOM records"}

    try:
        from openbabel import pybel  # type: ignore[import-not-found]
    except ImportError:
        return {"error": "openbabel-wheel is not installed; cannot convert PDB to PDBQT"}

    try:
        mol = next(pybel.readfile("pdb", str(pdb_path)))
        mol.addh()
        mol.calccharges()
        # -xr = rigid receptor (no torsion markers). Vina rejects PDBQT with ROOT/BRANCH
        # tags for the receptor side; those are only valid for the flexible ligand.
        mol.write("pdbqt", str(pdbqt_path), overwrite=True, opt={"r": None})
    except Exception as e:
        return {"error": f"Open Babel could not convert PDB → PDBQT: {e}"}

    site = {
        "label": f"{description} ({accession}, {organism})" if description else label,
        "uniprot": accession,
        "pdb_source": "alphafold",
        "pdb_version": entry.get("latestVersion"),
        "box_center": box["box_center"],
        "box_size": box["box_size"],
        "description": description or label,
        "organism": organism,
        "disease_hints": [],
        "reference_ligand_smiles": None,
    }
    site_path.write_text(json.dumps(site, indent=2))
    return {"key": accession.lower(), "label": site["label"], "pdbqt_path": str(pdbqt_path), "site": site, "cached": False}


if __name__ == "__main__":
    out = prep_alphafold_receptor(json.loads(sys.argv[1]) if len(sys.argv) > 1 else {"target": "P37231"})
    print(json.dumps(out, indent=2))
