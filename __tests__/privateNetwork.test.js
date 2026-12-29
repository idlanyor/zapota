import { blockPrivateRequests, isPrivateAddress } from '../src/lib/privateNetwork.js';

test.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.31.0.1', true],
    ['192.168.1.1', true],
    ['169.254.169.254', true],
    ['::1', true],
    ['::ffff:127.0.0.1', true],
    ['fd00::1', true],
    ['8.8.8.8', false],
    ['172.32.0.1', false],
    ['::ffff:8.8.8.8', false],
    ['2606:4700::1111', false],
])('isPrivateAddress(%s) is %s', (ip, expected) => {
    expect(isPrivateAddress(ip)).toBe(expected);
});

test.each([
    ['http://127.0.0.1:8080/', 'blockedbyclient'],
    ['http://2130706433/', 'blockedbyclient'],
    ['http://[::1]/', 'blockedbyclient'],
    ['file:///etc/passwd', 'blockedbyclient'],
    ['http://8.8.8.8/', 'continue'],
    ['data:text/plain,hi', 'continue'],
])('request to %s: %s', async (url, expected) => {
    let handler;
    await blockPrivateRequests({
        setRequestInterception: async () => {},
        on: (_, fn) => (handler = fn),
    });
    const results = [];
    await handler({
        url: () => url,
        continue: async () => results.push('continue'),
        abort: async (reason) => results.push(reason),
    });
    expect(results).toEqual([expected]);
});
