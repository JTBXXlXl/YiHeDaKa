import { retiredHttpContract } from './helpers/retired-http-contract';

retiredHttpContract('signin', [
  ['POST', 'activities/id/checkin-sessions'],
  ['POST', 'checkin-sessions/id/signin'],
  ['POST', 'checkin-sessions/scan'],
  ['POST', 'checkin-sessions/id/qr-token'],
  ['POST', 'checkin-sessions/id/close'],
  ['POST', 'activities/id/checkin-sessions/drafts/id/retry'],
]);
