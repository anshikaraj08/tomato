import { z } from 'zod';
import { locationSchema } from '../../lib/geo.js';
import { acceptOffer, listOffers } from '../dispatch/service.js';
import { recordLocations } from './service.js';

const SELF = { roles: ['rider'], self: true };
const riderParams = z.strictObject({ id: z.guid() });
const offer = z.object({ offer_id: z.string(), order_id: z.string() });

export async function riderRoutes(app) {
  app.post(
    '/api/riders/:id/location',
    {
      config: SELF,
      schema: {
        params: riderParams,
        body: locationSchema,
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (request) => {
      await recordLocations([{ id: request.user.id, ...request.body }]);
      return { ok: true };
    },
  );

  app.get(
    '/api/riders/:id/offers',
    {
      config: SELF,
      schema: { params: riderParams, response: { 200: z.object({ offers: z.array(offer) }) } },
    },
    async (request) => ({ offers: await listOffers(request.user.id) }),
  );

  app.post(
    '/api/riders/:id/offers/:offerId/accept',
    {
      config: SELF,
      schema: {
        params: riderParams.extend({ offerId: z.guid() }),
        response: { 200: offer.extend({ status: z.literal('ACCEPTED') }) },
      },
    },
    (request) => acceptOffer(request.user.id, request.params.offerId),
  );
}
