from pathlib import Path
from portable import render_editor

Path('Metka.html').write_text(render_editor(Path('macbuild/Pometki.app/Contents/Resources')))
