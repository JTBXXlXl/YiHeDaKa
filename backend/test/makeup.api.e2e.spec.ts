import { retiredHttpContract } from './helpers/retired-http-contract';

retiredHttpContract('makeup', [
  ['GET', 'activities/id/makeup-rule'],
  ['PUT', 'activities/id/makeup-rule'],
  ['POST', 'activities/id/makeup-requests'],
  ['GET', 'me/makeup-requests'],
  ['POST', 'makeup-requests/id/approve'],
  ['POST', 'makeup-requests/id/reject'],
  ['POST', 'makeup-requests/id/submission'],
  ['POST', 'makeup-requests/id/drafts/id/retry'],
]);
