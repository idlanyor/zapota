import { sendPaymentRequest } from '../../services/irengBilling.js';
import { reply } from '../http.js';

const positiveInt = (v) => Number.isInteger(v) && v > 0;

export default [
    {
        // Called by the IrengCloud backend when a static-QRIS invoice is issued.
        method: 'POST',
        path: '/api/webhook/billing/payment-request',
        handler: async ({ body, getSocket }) => {
            const input = await body();
            const request = {
                reference: typeof input.reference === 'string' ? input.reference.trim() : '',
                externalId: typeof input.external_id === 'string' ? input.external_id.trim() : '',
                amount: Number(input.amount),
                baseAmount: Number(input.base_amount),
                uniqueCode: Number(input.unique_code),
            };
            if (
                !request.reference ||
                !request.externalId ||
                !positiveInt(request.amount) ||
                !positiveInt(request.baseAmount) ||
                !Number.isInteger(request.uniqueCode) ||
                request.amount !== request.baseAmount + request.uniqueCode
            ) {
                return reply(400, {
                    ok: false,
                    error: 'Invalid payload. Required: reference, external_id, amount = base_amount + unique_code',
                });
            }

            const sock = getSocket();
            if (!sock) return reply(503, { ok: false, error: 'WhatsApp is not connected' });

            const { messageId, reused } = await sendPaymentRequest(sock, {
                ...request,
                description: typeof input.description === 'string' ? input.description : null,
                customer: typeof input.customer === 'string' ? input.customer : null,
                type: typeof input.type === 'string' ? input.type : null,
            });
            return reply(200, { ok: true, data: { messageId, reused } });
        },
    },
];
