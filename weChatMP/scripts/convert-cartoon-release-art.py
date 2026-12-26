"""Convert existing cartoon WebP art to release-package image formats; no new art."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
for theme in ('grow-together', 'peach-soda'):
    for kind in ('avatar', 'cover', 'image'):
        source = root / 'assets/theme-placeholders' / theme / (kind + '.webp')
        with Image.open(source) as image:
            assert image.mode == 'RGB', source
            target = source.with_suffix('.jpg')
            image.save(target, 'JPEG', quality=85, optimize=True, subsampling=0)
            print(target.relative_to(root), target.stat().st_size)
source = root / 'assets/peach-soda/reader.webp'
with Image.open(source) as image:
    assert image.mode == 'RGBA', source
    target = source.with_suffix('.png')
    # Keep the original dimensions and transparent silhouette within the main-package budget.
    image.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(target, 'PNG', optimize=True)
    print(target.relative_to(root), target.stat().st_size)
