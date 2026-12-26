import { retiredHttpContract } from './helpers/retired-http-contract';

retiredHttpContract('signin progress', [
  ['GET', 'checkin-sessions/id/progress'],
  ['GET', 'checkin-sessions/id/members'],
  ['GET', 'ws/signin'],
]);
