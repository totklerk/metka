from pathlib import Path
import plistlib
from PIL import Image
import zipfile,stat
from portable import render_editor

app=Path('macbuild/Pometki.app')
info={
 'CFBundleName':'Метка','CFBundleDisplayName':'Метка','CFBundlePackageType':'APPL',
 'CFBundleIdentifier':'app.pometki.screenshoteditor','CFBundleInfoDictionaryVersion':'6.0',
 'CFBundleExecutable':'Metka','CFBundleVersion':'14','CFBundleShortVersionString':'1.8.0',
 'CFBundleDevelopmentRegion':'ru','LSMinimumSystemVersion':'12.0','CFBundleIconFile':'AppIcon',
 'LSApplicationCategoryType':'public.app-category.graphics-design','NSHighResolutionCapable':True,
}
(app/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
icon=Image.open('macbuild/icon-source.png').convert('RGBA')
icon=icon.resize((1024,1024),Image.Resampling.LANCZOS)
icon.save(app/'Contents/Resources/AppIcon.icns',format='ICNS')
resources=app/'Contents/Resources'
icon.resize((64,64),Image.Resampling.LANCZOS).save(resources/'AppIcon.png')
(resources/'Pometki.html').write_text(render_editor(resources))
native=(resources/'editor.html').read_text().replace("'self'", "'self' metka:")
native=native.replace('</body>','<script src="channel.js"></script></body>')
(resources/'MetkaNative.html').write_text(native)
output=Path.cwd()/'Metka-Mac.zip'
with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
 for f in sorted(app.rglob('*')):
  if f.is_file():
   path=f.relative_to(app)
   if path==Path('Contents/MacOS/Pometki'):path=path.with_name('Metka')
   entry=zipfile.ZipInfo.from_file(f,Path('Метка.app')/path)
   if path==Path('Contents/MacOS/Metka'):
    entry.create_system=3
    entry.external_attr=(stat.S_IFREG | 0o755)<<16
   archive.writestr(entry,f.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
with zipfile.ZipFile(output) as archive:
 assert archive.testzip() is None
 file=archive.getinfo('Метка.app/Contents/MacOS/Metka')
 assert file.external_attr>>16 & stat.S_IXUSR
 assert all('test' not in n and '/upload/' not in n for n in archive.namelist())
 print(output,output.stat().st_size,archive.namelist())
