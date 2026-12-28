"""Validate shipped raster decoding and self-contained SVG structure, without editing art."""
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
folder = ROOT / 'docs/theme-asset-packaging'
manifest = json.loads((folder / 'required-files.json').read_text(encoding='utf-8'))
results = []
for item in manifest['assets']:
    file = ROOT / item['file']
    if file.suffix == '.svg':
        source = file.read_text(encoding='utf-8')
        svg = ET.fromstring(source)
        assert svg.tag == '{http://www.w3.org/2000/svg}svg', str(file)
        assert svg.get('viewBox') or (svg.get('width') and svg.get('height')), str(file)
        ids = {element.get('id') for element in svg.iter() if element.get('id')}
        for element in svg.iter():
            assert element.tag.split('}')[-1] not in ('script', 'foreignObject'), str(file)
            for key, value in element.attrib.items():
                if key.split('}')[-1] == 'href':
                    assert value.startswith('#') and value[1:] in ids, str(file)
        for target in re.findall(r'url\([\s\'"]*([^\s)\'"]+)', source):
            assert target.startswith('#') and target[1:] in ids, f'{file}: {target}'
        results.append({'file': item['file'], 'check': 'SVG XML, dimensions and internal references valid'})
    else:
        with Image.open(file) as image:
            expected = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.gif': 'GIF'}
            assert image.format == expected[file.suffix.lower()], f'{file}: suffix/content mismatch ({image.format})'
            image.verify()
        with Image.open(file) as image:
            image.load()
            assert image.width > 0 and image.height > 0, str(file)
            results.append({'file': item['file'], 'check': 'raster fully decoded', 'width': image.width, 'height': image.height})
report = ROOT / 'docs/archive/reports/theme-asset-packaging/file-validation.json'
report.parent.mkdir(parents=True, exist_ok=True)
report.write_text(json.dumps({'scope': 'Local decoding/structure checks; not a device rendering claim.', 'files': results}, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Validated {len(results)} theme resource files.')
