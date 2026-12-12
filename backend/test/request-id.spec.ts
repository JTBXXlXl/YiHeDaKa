import { resolveRequestId } from '../src/common/http/request-id';

describe('resolveRequestId', () => {
  it('保留格式合法的调用方 requestId', () => {
    expect(resolveRequestId('client_req-123456')).toBe('client_req-123456');
  });

  it('拒绝过短和含控制字符的值并生成服务端 requestId', () => {
    expect(resolveRequestId('short')).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(resolveRequestId('unsafe\nheader')).toMatch(/^req_[0-9a-f-]{36}$/);
  });
});
