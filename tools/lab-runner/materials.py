"""Real materials data.

Two-tier lookup:
  1. A curated local table of common materials (metals, polymers, composites,
     ceramics, semiconductors, concrete, wood, and the porous laboratory
     substrates that reagent strips and sensors are built from) with the
     properties every real inventor actually needs: density, Young's modulus, yield /
     tensile strength, thermal conductivity, specific heat, melting point,
     bandgap, Poisson's ratio, source. Zero API latency, zero dependencies.

  2. Wikidata SPARQL fallback for anything not in the table. Free, no key,
     returns provenance URLs so the user can audit the number.

Values are from CRC Handbook, MatWeb aggregates, and manufacturer datasheets.
"""

from typing import Any, Dict, Optional
import json
import urllib.error
import urllib.request


UA = "Forge research tool (universal invention simulator)"


# key, aliases, density kg/m3, Young's modulus Pa, yield strength Pa (0 if N/A),
# ultimate tensile strength Pa, thermal conductivity W/mK, specific heat J/kgK,
# melting point K (0 if composite), Poisson's ratio, bandgap eV (0 for conductors),
# category, source/notes
MATERIALS = {
    # ------ steels
    "steel_a36":        {"aliases": ["a36", "mild steel", "s235"], "density": 7850, "E": 200e9, "sigma_y": 250e6, "sigma_u": 400e6, "k": 54, "cp": 490, "Tm": 1810, "nu": 0.3, "bandgap": 0, "category": "metal", "source": "ASTM A36 datasheet"},
    "steel_304_stainless": {"aliases": ["304", "ss304", "stainless 304", "18/8"], "density": 8000, "E": 193e9, "sigma_y": 215e6, "sigma_u": 505e6, "k": 16, "cp": 500, "Tm": 1700, "nu": 0.29, "bandgap": 0, "category": "metal", "source": "AK Steel 304 datasheet"},
    "steel_4140":       {"aliases": ["4140", "aisi 4140", "high tensile steel"], "density": 7850, "E": 210e9, "sigma_y": 655e6, "sigma_u": 950e6, "k": 42, "cp": 473, "Tm": 1700, "nu": 0.29, "bandgap": 0, "category": "metal", "source": "SAE/AISI 4140"},
    "steel_s275":       {"aliases": ["s275", "bs en 10025 s275"], "density": 7850, "E": 200e9, "sigma_y": 275e6, "sigma_u": 430e6, "k": 54, "cp": 490, "Tm": 1810, "nu": 0.3, "bandgap": 0, "category": "metal", "source": "BS EN 10025-2"},
    "steel_s355":       {"aliases": ["s355"], "density": 7850, "E": 210e9, "sigma_y": 355e6, "sigma_u": 490e6, "k": 50, "cp": 490, "Tm": 1810, "nu": 0.3, "bandgap": 0, "category": "metal", "source": "BS EN 10025-2"},
    # ------ aluminium alloys
    "aluminium_6061":   {"aliases": ["al6061", "6061", "al 6061-t6", "6061-t6", "aluminium", "aluminum"], "density": 2700, "E": 69e9, "sigma_y": 276e6, "sigma_u": 310e6, "k": 167, "cp": 896, "Tm": 925, "nu": 0.33, "bandgap": 0, "category": "metal", "source": "Al 6061-T6 handbook"},
    "aluminium_7075":   {"aliases": ["al7075", "7075", "7075-t6"], "density": 2810, "E": 71.7e9, "sigma_y": 503e6, "sigma_u": 572e6, "k": 130, "cp": 960, "Tm": 920, "nu": 0.33, "bandgap": 0, "category": "metal", "source": "Al 7075-T6"},
    # ------ titanium
    "titanium_grade5":  {"aliases": ["ti", "titanium", "ti-6al-4v", "grade 5 titanium", "ti64"], "density": 4430, "E": 113.8e9, "sigma_y": 880e6, "sigma_u": 950e6, "k": 6.7, "cp": 526, "Tm": 1878, "nu": 0.342, "bandgap": 0, "category": "metal", "source": "ASM Ti-6Al-4V"},
    # ------ copper, nickel, brass
    "copper":           {"aliases": ["cu", "copper", "electrolytic copper"], "density": 8960, "E": 120e9, "sigma_y": 70e6, "sigma_u": 220e6, "k": 401, "cp": 385, "Tm": 1358, "nu": 0.34, "bandgap": 0, "category": "metal", "source": "CRC Handbook"},
    "brass":            {"aliases": ["brass", "cuzn", "cartridge brass"], "density": 8500, "E": 100e9, "sigma_y": 200e6, "sigma_u": 500e6, "k": 120, "cp": 380, "Tm": 1193, "nu": 0.34, "bandgap": 0, "category": "metal", "source": "CRC Handbook"},
    "nickel":           {"aliases": ["ni", "nickel"], "density": 8900, "E": 207e9, "sigma_y": 59e6, "sigma_u": 317e6, "k": 90, "cp": 445, "Tm": 1728, "nu": 0.31, "bandgap": 0, "category": "metal", "source": "CRC Handbook"},
    "inconel_718":      {"aliases": ["inconel", "inconel 718", "in718"], "density": 8190, "E": 205e9, "sigma_y": 1034e6, "sigma_u": 1241e6, "k": 11.4, "cp": 435, "Tm": 1609, "nu": 0.29, "bandgap": 0, "category": "metal", "source": "SMC-079 Inconel 718"},
    # ------ polymers
    "pla":              {"aliases": ["polylactide", "polylactic acid", "pla plastic"], "density": 1240, "E": 3.5e9, "sigma_y": 59e6, "sigma_u": 59e6, "k": 0.13, "cp": 1800, "Tm": 423, "nu": 0.36, "bandgap": 0, "category": "polymer", "source": "NatureWorks Ingeo"},
    "petg":             {"aliases": ["pet-g", "pete-g", "petg"], "density": 1270, "E": 2.1e9, "sigma_y": 50e6, "sigma_u": 50e6, "k": 0.21, "cp": 1050, "Tm": 533, "nu": 0.4, "bandgap": 0, "category": "polymer", "source": "Eastman Eastar EB062"},
    "abs":              {"aliases": ["abs plastic"], "density": 1050, "E": 2.3e9, "sigma_y": 44e6, "sigma_u": 44e6, "k": 0.17, "cp": 1300, "Tm": 503, "nu": 0.35, "bandgap": 0, "category": "polymer", "source": "SABIC Cycolac"},
    "nylon_6":          {"aliases": ["pa6", "polyamide 6", "nylon"], "density": 1140, "E": 3e9, "sigma_y": 80e6, "sigma_u": 80e6, "k": 0.25, "cp": 1700, "Tm": 493, "nu": 0.39, "bandgap": 0, "category": "polymer", "source": "BASF Ultramid"},
    "ptfe":             {"aliases": ["teflon"], "density": 2200, "E": 0.5e9, "sigma_y": 14e6, "sigma_u": 25e6, "k": 0.25, "cp": 1000, "Tm": 600, "nu": 0.46, "bandgap": 0, "category": "polymer", "source": "Chemours Teflon PTFE"},
    "polycarbonate":    {"aliases": ["pc", "polycarbonate", "lexan"], "density": 1200, "E": 2.4e9, "sigma_y": 62e6, "sigma_u": 70e6, "k": 0.19, "cp": 1200, "Tm": 428, "nu": 0.37, "bandgap": 0, "category": "polymer", "source": "SABIC Lexan"},
    "epoxy":            {"aliases": ["epoxy resin"], "density": 1200, "E": 3.5e9, "sigma_y": 70e6, "sigma_u": 85e6, "k": 0.2, "cp": 1000, "Tm": 0, "nu": 0.35, "bandgap": 0, "category": "polymer", "source": "Hexion DER 331"},
    "silicone_rubber":  {"aliases": ["silicone", "pdms"], "density": 1250, "E": 0.001e9, "sigma_y": 0, "sigma_u": 7e6, "k": 0.2, "cp": 1400, "Tm": 0, "nu": 0.48, "bandgap": 0, "category": "polymer", "source": "Dow Sylgard 184"},
    # ------ composites
    "cfrp_quasi_iso":   {"aliases": ["cfrp", "carbon fibre", "carbon fiber", "carbon composite"], "density": 1600, "E": 70e9, "sigma_y": 600e6, "sigma_u": 600e6, "k": 1, "cp": 1000, "Tm": 0, "nu": 0.3, "bandgap": 0, "category": "composite", "source": "Toray T700 quasi-isotropic layup"},
    "gfrp":             {"aliases": ["gfrp", "glass fibre composite", "glass fiber composite", "fiberglass"], "density": 1900, "E": 40e9, "sigma_y": 400e6, "sigma_u": 400e6, "k": 0.3, "cp": 1000, "Tm": 0, "nu": 0.3, "bandgap": 0, "category": "composite", "source": "E-glass/epoxy UD"},
    # ------ ceramics / glass / concrete
    "alumina_99":       {"aliases": ["alumina", "al2o3"], "density": 3890, "E": 370e9, "sigma_y": 0, "sigma_u": 300e6, "k": 30, "cp": 880, "Tm": 2345, "nu": 0.22, "bandgap": 8.8, "category": "ceramic", "source": "CoorsTek AD-998"},
    "silicon_carbide":  {"aliases": ["sic", "silicon carbide"], "density": 3210, "E": 410e9, "sigma_y": 0, "sigma_u": 500e6, "k": 120, "cp": 750, "Tm": 3100, "nu": 0.14, "bandgap": 3.26, "category": "ceramic", "source": "Saint-Gobain Hexoloy"},
    "concrete_c30":     {"aliases": ["concrete", "reinforced concrete", "rc30", "c30/37"], "density": 2400, "E": 32e9, "sigma_y": 0, "sigma_u": 30e6, "k": 1.7, "cp": 880, "Tm": 0, "nu": 0.2, "bandgap": 0, "category": "ceramic", "source": "BS EN 206 C30/37 compressive strength"},
    "glass_soda_lime":  {"aliases": ["glass", "soda-lime glass", "window glass"], "density": 2520, "E": 72e9, "sigma_y": 0, "sigma_u": 50e6, "k": 1.0, "cp": 840, "Tm": 1700, "nu": 0.22, "bandgap": 4.0, "category": "ceramic", "source": "ASTM C1036"},
    # ------ semiconductors
    "silicon":          {"aliases": ["si", "silicon"], "density": 2329, "E": 130e9, "sigma_y": 0, "sigma_u": 7000e6, "k": 149, "cp": 700, "Tm": 1687, "nu": 0.28, "bandgap": 1.12, "category": "semiconductor", "source": "CRC Handbook"},
    "silicon_dioxide":  {"aliases": ["sio2", "quartz", "fused silica", "silica", "silicon dioxide"], "density": 2650, "E": 72e9, "sigma_y": 0, "sigma_u": 48e6, "k": 1.4, "cp": 740, "Tm": 1996, "nu": 0.17, "bandgap": 8.9, "category": "semiconductor", "source": "Heraeus Suprasil"},
    "gallium_arsenide": {"aliases": ["gaas"], "density": 5317, "E": 85e9, "sigma_y": 0, "sigma_u": 0, "k": 55, "cp": 326, "Tm": 1511, "nu": 0.31, "bandgap": 1.43, "category": "semiconductor", "source": "Ioffe Institute database"},
    "germanium":        {"aliases": ["ge", "germanium"], "density": 5323, "E": 103e9, "sigma_y": 0, "sigma_u": 0, "k": 60, "cp": 320, "Tm": 1211, "nu": 0.26, "bandgap": 0.66, "category": "semiconductor", "source": "Ioffe Institute database"},
    "gallium_nitride":  {"aliases": ["gan"], "density": 6150, "E": 181e9, "sigma_y": 0, "sigma_u": 0, "k": 130, "cp": 490, "Tm": 2773, "nu": 0.25, "bandgap": 3.4, "category": "semiconductor", "source": "Ioffe + NIST"},
    # ------ energy storage
    "lithium":          {"aliases": ["li", "lithium metal"], "density": 534, "E": 4.9e9, "sigma_y": 0, "sigma_u": 0, "k": 84, "cp": 3582, "Tm": 453, "nu": 0.36, "bandgap": 0, "category": "metal", "source": "CRC Handbook"},
    "graphite":         {"aliases": ["c", "graphite", "carbon"], "density": 2260, "E": 10e9, "sigma_y": 0, "sigma_u": 20e6, "k": 120, "cp": 710, "Tm": 3823, "nu": 0.3, "bandgap": 0, "category": "ceramic", "source": "POCO graphite datasheets"},
    "lifepo4":          {"aliases": ["lithium iron phosphate", "lfp"], "density": 3600, "E": 0, "sigma_y": 0, "sigma_u": 0, "k": 1.5, "cp": 950, "Tm": 0, "nu": 0, "bandgap": 3.7, "category": "battery_cathode", "source": "A123 datasheets; theoretical capacity 170 mAh/g"},
    # ------ wood
    "pine":             {"aliases": ["pine", "softwood", "spruce"], "density": 530, "E": 9e9, "sigma_y": 0, "sigma_u": 40e6, "k": 0.13, "cp": 1700, "Tm": 0, "nu": 0.35, "bandgap": 0, "category": "biological", "source": "Wood Handbook USDA"},
    "oak":              {"aliases": ["oak", "hardwood"], "density": 750, "E": 12e9, "sigma_y": 0, "sigma_u": 100e6, "k": 0.16, "cp": 1700, "Tm": 0, "nu": 0.37, "bandgap": 0, "category": "biological", "source": "Wood Handbook USDA"},
    "bamboo":           {"aliases": ["bamboo"], "density": 700, "E": 20e9, "sigma_y": 0, "sigma_u": 160e6, "k": 0.14, "cp": 1700, "Tm": 0, "nu": 0.3, "bandgap": 0, "category": "biological", "source": "Wood Handbook"},
    # ------ air / water (for engineering context)
    # ------ commodity polymers
    # These three are among the most-used plastics in the world and were absent,
    # so any idea involving a moulded part, a bottle or a pipe fell through to
    # the Wikidata fallback.
    "polypropylene":    {"aliases": ["pp", "polypropylene", "polypropene"], "density": 905, "E": 1.5e9, "sigma_y": 35e6, "sigma_u": 35e6, "k": 0.17, "cp": 1920, "Tm": 433, "nu": 0.42, "bandgap": 0, "category": "polymer", "source": "CRC Handbook / LyondellBasell Moplen homopolymer"},
    "hdpe":             {"aliases": ["hdpe", "high density polyethylene", "polyethylene"], "density": 960, "E": 1.0e9, "sigma_y": 26e6, "sigma_u": 30e6, "k": 0.48, "cp": 1900, "Tm": 403, "nu": 0.42, "bandgap": 0, "category": "polymer", "source": "CRC Handbook / Dow HDPE"},
    "ldpe":             {"aliases": ["ldpe", "low density polyethylene"], "density": 920, "E": 0.25e9, "sigma_y": 10e6, "sigma_u": 12e6, "k": 0.33, "cp": 2300, "Tm": 383, "nu": 0.45, "bandgap": 0, "category": "polymer", "source": "CRC Handbook"},
    "pvc_rigid":        {"aliases": ["pvc", "upvc", "rigid pvc", "polyvinyl chloride"], "density": 1400, "E": 3.0e9, "sigma_y": 45e6, "sigma_u": 52e6, "k": 0.17, "cp": 900, "Tm": 0, "nu": 0.38, "bandgap": 0, "category": "polymer", "source": "CRC Handbook; decomposes rather than melting"},
    "pet_film":         {"aliases": ["pet", "pet film", "mylar", "polyester film", "biaxially oriented pet", "bopet", "polyethylene terephthalate"], "density": 1390, "E": 4.0e9, "sigma_y": 100e6, "sigma_u": 230e6, "k": 0.2, "cp": 1100, "Tm": 528, "nu": 0.4, "bandgap": 0, "category": "polymer", "source": "DuPont Teijin Mylar A datasheet (biaxially oriented)"},
    "pva":              {"aliases": ["pva", "polyvinyl alcohol", "poly(vinyl alcohol)"], "density": 1250, "E": 2.5e9, "sigma_y": 40e6, "sigma_u": 55e6, "k": 0.2, "cp": 1550, "Tm": 503, "nu": 0.4, "bandgap": 0, "category": "polymer", "source": "Kuraray Poval; fully hydrolysed grade"},

    # ------ laboratory and diagnostic substrates
    # Added because the chemistry domain routes sensor, reagent and test-strip
    # ideas here, and every one of them is built from porous media the
    # engineering table had no entry for. Bulk (not skeletal) density is given,
    # because that is what a strip actually weighs and costs. Where a property
    # is meaningless for a porous mat or a loose powder it is 0, following this
    # table's convention for not-applicable rather than guessing a number.
    "cellulose_filter_paper": {"aliases": ["filter paper", "cellulose filter paper", "chromatography paper", "whatman paper", "cellulose paper"], "density": 480, "E": 2.0e9, "sigma_y": 0, "sigma_u": 25e6, "k": 0.05, "cp": 1340, "Tm": 0, "nu": 0.2, "bandgap": 0, "category": "lab_substrate", "source": "Whatman Grade 1 (87 g/m2, 180 um); chars rather than melting"},
    "nitrocellulose_membrane": {"aliases": ["nitrocellulose", "nitrocellulose membrane", "lateral flow membrane", "nc membrane"], "density": 420, "E": 1.0e9, "sigma_y": 0, "sigma_u": 8e6, "k": 0.06, "cp": 1400, "Tm": 0, "nu": 0.25, "bandgap": 0, "category": "lab_substrate", "source": "Cytiva/Sartorius lateral-flow membrane, ~135 um, 70-80% porosity; deflagrates near 433 K"},
    "glass_microfibre_filter": {"aliases": ["glass fibre filter", "glass fiber filter", "conjugate pad", "glass microfibre", "borosilicate microfibre"], "density": 250, "E": 0, "sigma_y": 0, "sigma_u": 1e6, "k": 0.04, "cp": 800, "Tm": 1100, "nu": 0.2, "bandgap": 0, "category": "lab_substrate", "source": "Whatman GF/B borosilicate microfibre; binder-free"},
    "silica_gel":       {"aliases": ["silica gel", "chromatography silica", "desiccant", "silica beads"], "density": 750, "E": 0, "sigma_y": 0, "sigma_u": 0, "k": 0.15, "cp": 920, "Tm": 0, "nu": 0, "bandgap": 0, "category": "lab_substrate", "source": "Grace Davisil; bulk density of the granular form, skeletal SiO2 is 2200"},
    # Two entries, not one. A cast microfiltration membrane is ~70-80% void, so
    # its density is a quarter of the solid polymer's. Collapsing them would
    # hand an engineering calculation a figure that is wrong by 4x, which is
    # the mistake "silica" invited before the bare alias was removed.
    "polyethersulfone_membrane": {"aliases": ["pes membrane", "polyethersulfone membrane", "pes filtration membrane", "polyethersulphone membrane"], "density": 340, "E": 0.3e9, "sigma_y": 0, "sigma_u": 5e6, "k": 0.06, "cp": 1100, "Tm": 0, "nu": 0.35, "bandgap": 0, "category": "lab_substrate", "source": "Sartorius/Pall PES microfiltration membrane, ~140 um, 70-80% porosity; amorphous, Tg 498 K, no melting point"},
    "polyethersulfone":  {"aliases": ["pes", "polyethersulfone", "polyethersulphone", "pesu"], "density": 1370, "E": 2.65e9, "sigma_y": 83e6, "sigma_u": 83e6, "k": 0.18, "cp": 1100, "Tm": 0, "nu": 0.39, "bandgap": 0, "category": "polymer", "source": "BASF Ultrason E6020 P and Roechling Sustason PES: E 2650-2700 MPa, Tg 225 C; solid unfilled grade, density 1290-1370 across sources"},
    "agarose_hydrogel": {"aliases": ["agarose", "agarose gel", "hydrogel", "agar"], "density": 1020, "E": 0.0001e9, "sigma_y": 0, "sigma_u": 0.05e6, "k": 0.6, "cp": 4100, "Tm": 358, "nu": 0.49, "bandgap": 0, "category": "lab_substrate", "source": "1-2% w/v gel; modulus is order-100 kPa and concentration-dependent, Tm is the gel-melt point"},
    "water":            {"aliases": ["h2o", "water"], "density": 1000, "E": 2.2e9, "sigma_y": 0, "sigma_u": 0, "k": 0.6, "cp": 4186, "Tm": 273, "nu": 0.5, "bandgap": 0, "category": "fluid", "source": "NIST"},
    "air":              {"aliases": ["air"], "density": 1.225, "E": 0, "sigma_y": 0, "sigma_u": 0, "k": 0.024, "cp": 1005, "Tm": 0, "nu": 0, "bandgap": 0, "category": "fluid", "source": "ISA sea level"},
}


def _normalise(name: str) -> str:
    return name.strip().lower().replace("-", "_").replace(" ", "_").replace("/", "_")


def _lookup_curated(name: str) -> Optional[str]:
    """Return a canonical key (eg 'steel_a36') for the given name, or None."""
    needle = _normalise(name)
    if needle in MATERIALS:
        return needle
    for key, record in MATERIALS.items():
        if needle == _normalise(key):
            return key
        for alias in record.get("aliases", []):
            if needle == _normalise(alias):
                return key
    # Partial-match fallback: check if any curated alias appears inside the needle
    # (eg "s275 structural steel" contains "s275", so matches steel_s275). Score by
    # longest alias wins so "s275" beats "steel".
    best_match: Optional[tuple[int, str]] = None
    for key, record in MATERIALS.items():
        candidates = [key, *record.get("aliases", [])]
        for candidate in candidates:
            token = _normalise(candidate)
            if len(token) >= 3 and token in needle:
                if best_match is None or len(token) > best_match[0]:
                    best_match = (len(token), key)
    return best_match[1] if best_match else None


def _wikidata_fallback(name: str) -> Optional[Dict[str, Any]]:
    """Free Wikidata REST search for a material we don't have curated.

    Returns a thin record with just a label and URL — scientist-grade numbers
    need the user to add an MP API key.
    """
    url = f"https://www.wikidata.org/w/api.php?action=wbsearchentities&search={urllib.request.quote(name)}&language=en&format=json&type=item&limit=1"
    try:
        request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=10) as response:
            body = json.load(response)
            hits = body.get("search") or []
            if not hits:
                return None
            hit = hits[0]
            return {
                "name": hit.get("label", name),
                "description": hit.get("description", ""),
                "wikidata_id": hit.get("id"),
                "url": hit.get("concepturi") or f"https://www.wikidata.org/wiki/{hit.get('id')}",
                "source": "wikidata",
            }
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError):
        return None


def material_lookup(args: Dict[str, Any]) -> Dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"error": "name required"}
    key = _lookup_curated(name)
    if key:
        record = dict(MATERIALS[key])
        return {
            "key": key, "query": name, "source": "curated",
            "provenance": record.get("source", "Forge curated table"),
            "category": record.get("category"),
            "density_kg_per_m3": record.get("density"),
            "youngs_modulus_Pa": record.get("E"),
            "yield_strength_Pa": record.get("sigma_y") or None,
            "ultimate_tensile_strength_Pa": record.get("sigma_u") or None,
            "thermal_conductivity_W_per_mK": record.get("k"),
            "specific_heat_J_per_kgK": record.get("cp"),
            "melting_point_K": record.get("Tm") or None,
            "poissons_ratio": record.get("nu") or None,
            "bandgap_eV": record.get("bandgap") or None,
            "aliases": record.get("aliases", []),
        }
    if args.get("offline"):
        # Research is off in Settings: the curated table is all there is.
        return {"error": f"'{name}' is not in Forge's curated table, and research is off, so Wikidata was not asked. Try: steel, aluminium, titanium, copper, PLA, PETG, CFRP, silicon, concrete, GaN, etc."}
    fallback = _wikidata_fallback(name)
    if fallback:
        return {"key": None, "query": name, "source": "wikidata", "wikidata": fallback, "error": "Material is not in Forge's curated table. Wikidata matched it but gives no engineering properties — supply a Materials Project API key in Settings to look up full data."}
    return {"error": f"No curated or Wikidata match for '{name}'. Try: steel, aluminium, titanium, copper, PLA, PETG, CFRP, silicon, concrete, GaN, etc."}


def material_list(args: Dict[str, Any]) -> Dict[str, Any]:
    """List all curated materials, optionally filtered by category."""
    category = str(args.get("category") or "").strip().lower()
    out = []
    for key, record in MATERIALS.items():
        if category and record.get("category") != category:
            continue
        out.append({"key": key, "category": record.get("category"), "aliases": record.get("aliases", [])[:2]})
    return {"total": len(out), "materials": out}


if __name__ == "__main__":
    import sys
    name = " ".join(sys.argv[1:]) or "steel"
    print(json.dumps(material_lookup({"name": name}), indent=2))
