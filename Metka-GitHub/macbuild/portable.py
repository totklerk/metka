from base64 import b64encode
from hashlib import sha256

def render_editor(resources):
    html = (resources/'editor.html').read_text()
    css = (resources/'editor.css').read_text()
    script = (resources/'editor.js').read_text()
    icon = b64encode((resources/'AppIcon.png').read_bytes()).decode()
    html = html.replace('href="AppIcon.png"', 'href="data:image/png;base64,'+icon+'"')
    html = html.replace('<link rel="stylesheet" href="editor.css">', '<style>'+css+'</style>')
    html = html.replace('<script src="editor.js"></script>', '<script>'+script+'</script>')
    digest = b64encode(sha256(script.encode()).digest()).decode()
    return (html.replace("script-src 'self';", f"script-src 'sha256-{digest}';")
                .replace("style-src 'self' 'unsafe-inline';", "style-src 'unsafe-inline';"))
