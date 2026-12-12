import { request } from './http';

export interface PhoneBinding { bound: boolean; maskedPhone?: string; boundAt?: string }

export const phoneService = {
  get: () => request<PhoneBinding>({ path: '/me/phone-binding', showErrorToast: false }),
  bind: (code: string) => request<PhoneBinding, { code: string }>({ path: '/me/phone-bindings/wechat', method: 'POST', data: { code }, showErrorToast: false }),
  replace: (code: string) => request<PhoneBinding, { code: string }>({ path: '/me/phone-bindings/replace', method: 'POST', data: { code }, showErrorToast: false }),
  unbind: () => request<PhoneBinding, Record<string, unknown>>({ path: '/me/phone-binding', method: 'DELETE', data: {}, showErrorToast: false }),
};
