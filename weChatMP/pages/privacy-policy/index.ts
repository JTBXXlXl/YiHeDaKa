import {
  PRIVACY_POLICY_BLOCKS,
  PRIVACY_POLICY_META,
} from '../../constants/privacy-policy';

Page({
  data: {
    title: PRIVACY_POLICY_META.title,
    updatedAt: PRIVACY_POLICY_META.updatedAt,
    effectiveAt: PRIVACY_POLICY_META.effectiveAt,
    blocks: PRIVACY_POLICY_BLOCKS,
  },
});
