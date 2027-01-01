import type { Cli } from "./cli.ts";

export const pinnedBuild = (build: string) =>
	/^noca 0\.0\.2 \(commit: 0807956d52a0da2664259973ceb5d1e9122dd00f, built: [^\r\n]+\)$/.test(build.trim());

// v0.0.2 can fetch OpenShell from a *status* command. Require the installed cache and its expected version first.
// A clean machine needs the operator, not an unattended installation. Never run an arbitrary manifest path.
const cached = `
import os, platform, subprocess, sys
from pathlib import Path
arch = {'arm64':'arm64','aarch64':'arm64','x86_64':'amd64'}[platform.machine()]
root = Path(os.getenv('NOCA_CREDENTIAL_ROOT') or Path.cwd()/'.noca')/'openshell'
if not (root/'gateway/manifest.yaml').is_file():
    print('missing')
else:
    binary = root/'v0.1.4'/(sys.platform+'-'+arch)/'openshell'
    version = subprocess.check_output([binary,'--version'], stderr=subprocess.STDOUT, timeout=5).split()[-1]
    print('ok' if version in (b'0.1.4',b'v0.1.4') else 'unsupported')
`;
export async function openShellCache(cli: Cli): Promise<"ready" | "missing" | "unverified"> {
	const cache = (await cli(["-ISB", "-c", cached], "python3").catch(() => "")).trim();
	return cache === "ok" ? "ready" : cache === "missing" ? "missing" : "unverified";
}

// NOCA's managed callback can pin on first contact. The operator must already have pinned this
// host in NOCA's own store before a service check; missing, hashed and wildcard-only entries fail closed.
const pinned = `
import os, sys
from pathlib import Path
root = Path(os.getenv('NOCA_CREDENTIAL_ROOT') or Path.cwd()/'.noca')
with (root/'known_hosts').open() as hosts:
    for line in hosts:
        fields = line.split()
        if len(fields) >= 3 and sys.argv[1] in fields[0].split(','):
            print('ok')
            break
`;
export async function trustsDesktop(cli: Cli, record: Record<string, unknown>) {
	if (record.kind === "local") return true;
	const { address, port } = record;
	if (
		typeof address !== "string" ||
		!/^[a-zA-Z0-9._:-]{1,253}$/.test(address) ||
		typeof port !== "number" ||
		!Number.isInteger(port) ||
		port < 1 ||
		port > 65535
	)
		return false;
	const key = port === 22 ? (address.includes(":") ? `[${address}]` : address) : `[${address}]:${port}`;
	return (await cli(["-ISB", "-c", pinned, key], "python3").catch(() => "")).trim() === "ok";
}
