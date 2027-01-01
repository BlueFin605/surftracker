/**
 * The tools that change something, only ever run for a person who allows changes. None of them deletes. Forecast and
 * surfcam links are not arguments, and a change leaves them as they are.
 */
import type { Rating } from '@surftracker/surf-core';
import { addLocation, addSpot, changeLocation, changeRating, changeSpot, logSurf, type Changing } from '../changes';
import { listPlaces } from '../views';
import { placeReply, ratingReplies, spotReply, ToolError, written } from './replies';
import type { Session } from './user-scope';

export const NEW_PLACES_A_DAY = 10;

const changing = (session: Session): Changing => ({
  sub: session.sub,
  open: () => session.changeStore(),
  conditions: session.conditions,
  now: session.now,
  async beforeNewPlace() {
    if ((await session.countNewPlace()) > NEW_PLACES_A_DAY) {
      throw new ToolError('limit_reached', `An assistant may add ${NEW_PLACES_A_DAY} places and spots a day, and they are used up. It starts again at midnight UTC.`);
    }
  },
});

function somethingIn(patch: object): object {
  if (Object.values(patch).every((value) => value === undefined)) throw new ToolError('invalid_argument', 'Say what to change.');
  return patch;
}

/** The names are only an extra: without them the surf is still saved, and an error would have it logged a second time. */
async function saved(session: Session, rating: Rating) {
  const known = await session.changeStore().then(listPlaces).catch(() => []);
  return { saved: ratingReplies(known)(rating) };
}

export const logSurfTool = async (session: Session, surf: object) => saved(session, await logSurf(changing(session), surf));

export const changeRatingTool = async (session: Session, { ratingId, ...patch }: { ratingId: string }) =>
  saved(session, await changeRating(changing(session), ratingId, somethingIn(patch)));

export const addLocationTool = async (session: Session, place: object) => ({ saved: placeReply(await addLocation(changing(session), place)) });

export const addSpotTool = async (session: Session, { locationId, ...spot }: { locationId: string }) => {
  const added = await addSpot(changing(session), locationId, spot);
  return { saved: { locationId: added.locationId, ...spotReply(added) } };
};

export async function changeLocationTool(session: Session, { locationId, ...patch }: { locationId: string }) {
  const { id, name, lat, lon } = await changeLocation(changing(session), locationId, somethingIn(patch));
  return { saved: { locationId: id, name: written(name), lat, lon } };
}

export async function changeSpotTool(session: Session, { spotId, ...patch }: { spotId: string }) {
  const spot = await changeSpot(changing(session), spotId, somethingIn(patch));
  return { saved: { locationId: spot.locationId, ...spotReply(spot) } };
}
