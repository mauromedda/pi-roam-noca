import type { Cli } from "./cli.ts";
import { prompt, type Route, type Runtime } from "./setup.ts";

// One inference from the account running NOCA, like skills/noca-model/smoke.py. Isolated Python, no shell, proxies,
// redirects, keys, file writes or tool execution. Even a malformed or enormous model response stays on that machine.
const smoke = String.raw`
import base64, calendar, http.client, json, os, stat, struct, subprocess, sys, time, zlib
from pathlib import Path
mode, alias, color, pid = sys.argv[1:]
colors = {'red': b'\xff\0\0', 'green': b'\0\xff\0', 'blue': b'\0\0\xff'}
def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag+data))
header = struct.pack('>IIBBBBB', 256, 256, 8, 2, 0, 0, 0)
pixels = (b'\0' + colors[color] * 256) * 256
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b'')
image = 'data:image/png;base64,' + base64.b64encode(png).decode('ascii')
tool = {'name':'report_color', 'parameters':{'type':'object', 'required':['color'], 'additionalProperties':False,
        'properties':{'color':{'type':'string', 'enum':list(colors)}}}}
text = ${JSON.stringify(prompt)}
body = {'model':alias, 'tool_choice':'required'}
if mode == 'native':
    path = '/v1/chat/completions'
    content = [{'type':'text','text':text}, {'type':'image_url','image_url':{'url':image}}]
    body.update(messages=[{'role':'user','content':content}], tools=[{'type':'function','function':tool}], stream=False)
else:
    path = '/v1/responses'
    content = [{'type':'input_text','text':text}, {'type':'input_image','image_url':image}]
    body.update(input=[{'role':'user','content':content}], tools=[{'type':'function',**tool}], stream=True, store=False)

def check(raw):
    if mode == 'native':
        choice, = json.loads(raw)['choices']
        call, = choice['message']['tool_calls']
        if call['type'] != 'function' or not call['id']: return False
        fn = call['function']
    else:
        events = [json.loads(line[5:]) for line in raw.splitlines()
                  if line.startswith(b'data:') and line[5:].strip() != b'[DONE]']
        response, = [e['response'] for e in events if e['type'] == 'response.completed']
        if response.get('status') != 'completed': return False
        fn, = [item for item in response['output'] if item['type'] == 'function_call']
        if not fn['call_id']: return False
    return fn['name'] == 'report_color' and json.loads(fn['arguments']) == {'color':color}

# NOCA v0.0.2 reports counts, not active destinations. Only trust a managed daemon started from the
# account's unchanged config. Even an apparently successful hot reload requires a new operator check.
def owned():
    root = Path(os.getenv('NOCA_CREDENTIAL_ROOT') or Path.home()/'.noca')
    cfg, marker = root/'router.yaml', root/'router.pid'
    executable = (Path.home()/'.local/bin/noca').resolve(strict=True)
    uid = os.geteuid()
    if sys.platform not in ('darwin','linux') or not root.is_absolute() or root.resolve() != root: return False
    def command(*args):
        return subprocess.check_output(args, timeout=3, stderr=subprocess.DEVNULL,
            env={'TZ':'UTC','LC_ALL':'C','PATH':'/usr/bin:/bin:/usr/sbin'}).decode().strip()
    info = marker.lstat()
    if info.st_uid != uid or not stat.S_ISREG(info.st_mode) or info.st_size > 32 or marker.read_text().strip() != pid:
        return False
    lsof = '/usr/sbin/lsof' if sys.platform == 'darwin' else '/usr/bin/lsof'
    sockets = command(lsof,'-nP','-iTCP:8090','-sTCP:LISTEN','-Fpn').splitlines()
    if [v for v in sockets if v.startswith(('p','n'))] != ['p'+pid,'n127.0.0.1:8090']: return False
    if sys.platform == 'linux':
        if not os.path.samefile('/proc/'+pid+'/exe', executable): return False
    elif 'n'+str(executable) not in command(lsof,'-nP','-a','-p',pid,'-d','txt','-Fn').splitlines(): return False
    proc = command('/bin/ps','-ww','-p',pid,'-o','uid=','-o','lstart=','-o','command=').split(None,6)
    if len(proc) != 7 or proc[0] != str(uid) or proc[6] != str(executable)+' _router-serve --router-config '+str(cfg):
        return False
    started = calendar.timegm(time.strptime(' '.join(proc[1:6]), '%a %b %d %H:%M:%S %Y'))
    config = cfg.lstat()
    return (stat.S_ISREG(config.st_mode) and config.st_uid == uid and config.st_nlink == 1 and
            max(config.st_mtime, config.st_ctime) < started <= info.st_mtime)

conn = http.client.HTTPConnection('127.0.0.1', 8090, timeout=30)
try:
    # The CLI's healthy flag omits a pending credential reload: an old configuration might still be serving.
    conn.request('GET', '/health')
    reply = conn.getresponse()
    raw = reply.read(4097)
    live = json.loads(raw) if reply.status == 200 and len(raw) <= 4096 else {}
    if (not isinstance(live,dict) or live.get('pid') != int(pid) or live.get('status') != 'ok' or
        live.get('credential_reload_pending') is not False or conn.sock is None or not owned()):
        print('changed')
    else:
        conn.request('POST', path, json.dumps(body), {'Content-Type':'application/json'})
        reply = conn.getresponse()
        raw = reply.read(1048577)
        print('ok' if reply.status == 200 and len(raw) <= 1048576 and check(raw) else 'failed')
except (LookupError, TypeError, ValueError, RecursionError):
    print('failed')
except (OSError, http.client.HTTPException):
    print('unknown')
finally:
    conn.close()
`;

export async function testModel(cli: Cli, runtime: Runtime, { alias, color }: Route, pid: number) {
	const answer = (
		await cli(["-ISB", "-c", smoke, runtime, alias, color, String(pid)], "python3").catch(() => "")
	).trim();
	if (answer === "changed" || answer === "failed") return answer;
	return answer === "ok" ? "passed" : "unknown";
}
