"""Prepare a bundled receptor PDBQT + site.json from an RCSB PDB entry.

Usage: python prep_receptor.py <key> <pdb_id> <chain> <ligand_resname> <label> <description> <reference_ligand_name> <reference_smiles> <disease_hints_csv>
"""
import json, os, sys, urllib.request
from openbabel import pybel

key = sys.argv[1]
pdb_id = sys.argv[2]
chain_spec = sys.argv[3]  # Either "A" or "A/C" for separate receptor/ligand chains
if "/" in chain_spec:
    chain, lig_chain = chain_spec.split("/")
else:
    chain = lig_chain = chain_spec
ligand_resname = sys.argv[4]
label = sys.argv[5]; description = sys.argv[6]; ref_name = sys.argv[7]; ref_smiles = sys.argv[8]; hints_csv = sys.argv[9]
out = os.path.join("receptors", key)
os.makedirs(out, exist_ok=True)

pdb_file = os.path.join(out, "source.pdb")
if not os.path.exists(pdb_file):
    url = f"https://files.rcsb.org/download/{pdb_id}.pdb"
    print(f"Downloading {url}")
    urllib.request.urlretrieve(url, pdb_file)

with open(pdb_file) as f:
    lines = f.readlines()

# Find UniProt accession from DBREF records
uniprot = None
for l in lines:
    if l.startswith("DBREF") and " UNP " in l and l[12] == chain:
        parts = l.split()
        try:
            uniprot = parts[parts.index("UNP") + 1]
            break
        except ValueError:
            pass

# Ligand atoms for box centre
lig_atoms = [l for l in lines if l.startswith("HETATM") and l[17:20].strip() == ligand_resname and l[21] == lig_chain]
if not lig_atoms:
    print(f"WARNING: no ligand {ligand_resname} on chain {chain}")
    sys.exit(2)
xs = [float(l[30:38]) for l in lig_atoms]; ys = [float(l[38:46]) for l in lig_atoms]; zs = [float(l[46:54]) for l in lig_atoms]
cx, cy, cz = sum(xs)/len(xs), sum(ys)/len(ys), sum(zs)/len(zs)
# Box size: padded bounding box of the ligand (min 20Å)
rx = max(max(xs) - min(xs), 14) + 8
ry = max(max(ys) - min(ys), 14) + 8
rz = max(max(zs) - min(zs), 14) + 8

# Receptor: only ATOM records on chain
rec_pdb = os.path.join(out, "receptor.pdb")
with open(rec_pdb, "w") as w:
    for l in lines:
        if l.startswith("ATOM") and l[21] == chain:
            w.write(l)
    w.write("END\n")

rec = next(pybel.readfile("pdb", rec_pdb))
rec.addh()
pdbqt_out = os.path.join(out, "receptor.pdbqt")
rec.write("pdbqt", pdbqt_out, overwrite=True, opt={"r": None, "x": None})
pdbqt_lines = sum(1 for _ in open(pdbqt_out))

site = {
    "key": key,
    "uniprot": uniprot,
    "pdb": pdb_id,
    "label": label,
    "description": description,
    "disease_hints": [h.strip() for h in hints_csv.split(",") if h.strip()],
    "box_center": [round(cx, 2), round(cy, 2), round(cz, 2)],
    "box_size": [round(rx, 1), round(ry, 1), round(rz, 1)],
    "reference_ligand": ref_name,
    "reference_ligand_smiles": ref_smiles,
    "license_note": f"Receptor derived from PDB entry {pdb_id} (public domain).",
}
with open(os.path.join(out, "site.json"), "w") as f:
    json.dump(site, f, indent=2)
# Clean up intermediate files; only receptor.pdbqt + site.json are shipped.
os.remove(pdb_file); os.remove(rec_pdb)
print(f"{key}: receptor.pdbqt ({pdbqt_lines} lines), box [{rx:.0f}x{ry:.0f}x{rz:.0f}] at ({cx:.1f},{cy:.1f},{cz:.1f}), UniProt {uniprot}")
