// Offline only. Exercise the installed Zapo CJS codec and stanza classifier.
const { dirname, join } = require('node:path');
const dist = dirname(require.resolve('zapo-js'));
const { proto } = require(join(dist, 'proto.js'));
const { resolveMessageTypeAttr } = require(join(dist, 'message/encode/content.js'));

const text = { conversation: 'tes' };
const keys = process.argv.slice(2);
const candidates = keys.length ? keys : ['spoilerMessage', 'questionMessage', 'customMessage'];

function probe(body) {
    const bytes = proto.Message.encode(body).finish();
    const decoded = proto.Message.decode(bytes);
    return {
        field: Object.keys(body)[0],
        bytes: bytes.length,
        stanza: bytes.length ? resolveMessageTypeAttr(decoded) : '-',
        decoded: JSON.stringify(decoded),
    };
}

// Extra arguments are field names to try specifically as FutureProofMessage wrappers.
console.table([probe(text), ...candidates.map(key => probe({ [key]: { message: text } }))]);
