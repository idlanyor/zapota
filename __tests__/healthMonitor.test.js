import { jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMonitor } from '../src/services/healthMonitor.js';

let dir;
let clock;
let up;
let notify;
let monitor;

beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'health-'));
    clock = 1_000_000;
    up = true;
    notify = jest.fn(async () => {});
    monitor = createMonitor({
        getTargets: () => [['Web', 'http://web']],
        check: async () => up,
        notify,
        heartbeatFile: path.join(dir, 'heartbeat'),
        now: () => clock,
    });
});

afterEach(() => fs.rm(dir, { recursive: true }));

const ticks = async (n) => {
    for (let i = 0; i < n; i++) await monitor.tick();
};

test('one alert after three failures in a row, one message on recovery', async () => {
    up = false;
    await ticks(2);
    expect(notify).not.toHaveBeenCalled();
    await ticks(3);
    expect(notify).toHaveBeenCalledTimes(1);
    up = true;
    await ticks(2);
    expect(notify.mock.calls.map(([t]) => t)).toEqual([
        expect.stringMatching(/tidak menjawab/),
        expect.stringMatching(/normal lagi/),
    ]);
});

test('a short blip stays quiet and an undelivered alert is retried', async () => {
    up = false;
    await ticks(2);
    up = true;
    await ticks(1);
    expect(notify).not.toHaveBeenCalled();

    up = false;
    notify.mockRejectedValueOnce(new Error('offline'));
    await ticks(2);
    await expect(monitor.tick()).rejects.toThrow('offline');
    await monitor.tick();
    expect(notify).toHaveBeenCalledTimes(2);
});

test('reports how long the bot itself was away', async () => {
    await monitor.reportGap();
    await ticks(1);
    clock += 60_000;
    await monitor.reportGap();
    expect(notify).not.toHaveBeenCalled();
    clock += 10 * 60_000;
    await monitor.reportGap();
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/11 menit/));
});
