import type { Cli } from "./cli.ts";
import { prompt, type Route, type Runtime } from "./setup.ts";

// One request from the account running NOCA, like skills/noca-model/smoke.py. Isolated Python, no shell, proxies,
// redirects, keys, files or tool execution. Even a malformed or enormous model response stays on that machine.
const smoke = String.raw`
import base64, http.client, json, struct, sys, zlib
mode, alias, color = sys.argv[1:]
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

conn = http.client.HTTPConnection('127.0.0.1', 8090, timeout=30)
try:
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

export async function testModel(cli: Cli, runtime: Runtime, { alias, color }: Route) {
	const answer = await cli(["-ISB", "-c", smoke, runtime, alias, color], "python3").catch(() => "");
	return answer.trim() === "ok" ? "passed" : answer.trim() === "failed" ? "failed" : "unknown";
}
