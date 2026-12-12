import {
  SERVICE_AGREEMENT_BLOCKS,
  SERVICE_AGREEMENT_META,
} from '../../constants/service-agreement';

Page({
  data: {
    title: SERVICE_AGREEMENT_META.title,
    updatedAt: SERVICE_AGREEMENT_META.updatedAt,
    effectiveAt: SERVICE_AGREEMENT_META.effectiveAt,
    blocks: SERVICE_AGREEMENT_BLOCKS,
  },
});
