import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [net, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
]) {
    blocked.addSubnet(net, prefix, 'ipv4');
    blocked.addSubnet(`::ffff:${net}`, 96 + prefix, 'ipv6');
}
for (const [net, prefix] of [
    ['::', 127],
    ['64:ff9b::', 96],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8],
]) {
    blocked.addSubnet(net, prefix, 'ipv6');
}

export const isPrivateAddress = (ip) => blocked.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

const isPublicHost = async (hostname) => {
    const addresses = await lookup(hostname.replace(/^\[|\]$/g, ''), { all: true });
    return addresses.every(({ address }) => !isPrivateAddress(address));
};

/**
 * Abort every page request (including redirects and subresources) to a private address.
 * shortcut: Chrome resolves DNS again and WebSockets are not intercepted; use a filtering proxy if that matters.
 */
export const blockPrivateRequests = async (page) => {
    const hosts = new Map();
    await page.setRequestInterception(true);
    page.on('request', async (request) => {
        try {
            const { protocol, hostname } = new URL(request.url());
            if (protocol === 'data:' || protocol === 'blob:') return await request.continue();
            if (protocol !== 'http:' && protocol !== 'https:')
                return await request.abort('blockedbyclient');
            if (!hosts.has(hostname))
                hosts.set(
                    hostname,
                    isPublicHost(hostname).then(
                        (ok) => (ok ? null : 'blockedbyclient'),
                        () => 'namenotresolved'
                    )
                );
            const reason = await hosts.get(hostname);
            await (reason ? request.abort(reason) : request.continue());
        } catch {
            // The page can close while a request is still being checked.
        }
    });
};
