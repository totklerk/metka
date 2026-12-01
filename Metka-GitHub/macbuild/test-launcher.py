import os
import subprocess
import tempfile
import time
from pathlib import Path

from zipfile import ZipFile

with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    with ZipFile('Metka-Mac.zip') as archive:
        archive.extractall(root/'Проверка с пробелом')
    executable = root/'Проверка с пробелом/Метка.app/Contents/MacOS/Metka'
    mock = root/'osascript-mock'
    mock.write_text("""#!/bin/sh
if [ "$1" = "-l" ]; then
    [ -s "$4/Pometki.html" ] || exit 5
    case "$TEST_MODE" in
        ready) touch "$5/ready";;
        closed) touch "$5/closed";;
        fail) echo 'test error' >&2; touch "$5/failed" "$5/closed"; exit 1;;
        early) exit 0;;
        slow) sleep 1;;
    esac
else
    [ -s "$1" ] && [ -s "$2" ] && [ -s "$3" ] || exit 4
    cp "$3" "$TEST_RESULT"
fi
""")
    mock.chmod(0o755)
    script = executable.read_text().replace('/usr/bin/osascript', str(mock)).replace('sleep 1','sleep 0.01')
    executable.write_text(script)
    executable.chmod(0o755)
    for mode in ('ready', 'closed', 'fail', 'early', 'slow'):
        temp=root/mode
        temp.mkdir()
        result=temp/'report'
        child=subprocess.Popen([executable],env=dict(os.environ,TMPDIR=str(temp),TEST_RESULT=str(result),TEST_MODE=mode))
        child.wait(timeout=5)
        for _ in range(120):
            if result.exists() or not list(temp.glob('pometki.*')): break
            time.sleep(.015)
        assert result.exists()==(mode in ('fail','early','slow')),mode
        if mode=='fail': assert 'test error' in result.read_text()
        if mode=='slow': assert '25 с.' in result.read_text()
    print('Verified launch supervisor on ready, early close, failure, silent exit and timeout. macOS calls simulated.')
