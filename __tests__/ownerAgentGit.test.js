import { gitCommit, repoFile, rollbackTarget } from '../src/services/selfManagementService.js';
import { listSkills, readSkill } from '../src/lib/agentSkills.js';

test('git tools only accept explicit files', async () => {
    for (const bad of ['', '.', '-A', 'src', 'src/commands', '*.js', ':/', '../x']) {
        expect(() => repoFile(bad)).toThrow();
    }
    await expect(gitCommit('msg')).rejects.toThrow();
    await expect(gitCommit('msg', '.')).rejects.toThrow();
    await expect(rollbackTarget('src/index.js')).rejects.toThrow();
    await expect(rollbackTarget('src/commands/utility/etalase.js')).resolves.toBe(
        'src/commands/utility/etalase.js'
    );
});

test('skills load and unknown names are rejected', () => {
    expect(readSkill()).toContain('Owner Agent');
    expect(listSkills()).toEqual(expect.arrayContaining(['plugin', 'interaktif', 'database']));
    expect(readSkill('../.env')).toContain('tidak ada');
});
