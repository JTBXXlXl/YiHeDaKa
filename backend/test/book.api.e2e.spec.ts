import { retiredHttpContract } from './helpers/retired-http-contract';

retiredHttpContract('books', [
  ['POST', 'books'],
  ['GET', 'books'],
  ['GET', 'books/id/read'],
  ['POST', 'books/id/personal-reading/context'],
  ['POST', 'books/id/content/access'],
  ['POST', 'books/id/content/preview'],
  ['GET', 'groups/id/books'],
  ['POST', 'groups/id/books/create'],
  ['GET', 'activities/id/books'],
  ['POST', 'activities/id/books'],
]);
