import {
  readRecovery, recoveryKey, sanitizeRegisteredCheckouts, unassignedRecoveries, writeRecovery
} from './checkout-recovery';

describe('D5b registered checkout storage', () => {
  const requestKey = '12345678-1000-4000-8000-000000000001';
  const checkoutId = '12345678-1000-4000-8000-000000000002';
  const key = recoveryKey(17);
  const contents = (storage: Storage) => Object.fromEntries(Array.from({length:storage.length}, (_,i) => {
    const name = storage.key(i)!;
    return [name, storage.getItem(name)];
  }));
  const old = 'lilishop.checkout.v1:';
  const fingerprint = JSON.stringify({
    shipToAddress: {street:'synthetic shipping'}, billToAddress: {zipCode:'synthetic billing'},
    basketId:'basket-capability', shippingQuote:{id:'quote'}
  });
  const expected = {requestKey, checkoutId, quoted:true};
  const previous = JSON.stringify({requestKey, checkoutId, fingerprint, phone:'unused', email:'unused'});
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it('rewrites all known owners before hydration without touching unrelated data', () => {
    localStorage.setItem(old + '17', previous);
    localStorage.setItem(old + '18', previous);
    localStorage.setItem('language', 'fa');
    localStorage.setItem('consent', 'false');
    sessionStorage.setItem('lilishop.payment-return.v1', 'preserve');
    sessionStorage.setItem('guest', 'preserve');
    sanitizeRegisteredCheckouts();
    const clean = contents(localStorage);
    sanitizeRegisteredCheckouts();
    expect(contents(localStorage)).toEqual(clean);
    expect(contents(localStorage)).toEqual({[key]: JSON.stringify(expected),
      [recoveryKey(18)]: JSON.stringify(expected), language:'fa', consent:'false'});
    expect(contents(sessionStorage)).toEqual({'lilishop.payment-return.v1':'preserve', guest:'preserve'});
  });

  it('removes a legacy email key without trusting the email as an account identifier', () => {
    localStorage.setItem(old + 'synthetic@example.test', previous);
    sanitizeRegisteredCheckouts();
    sanitizeRegisteredCheckouts();
    const keys = unassignedRecoveries();
    expect(keys).toEqual(['lilishop.checkout.v2:pending:' + requestKey]);
    expect(contents(localStorage)).toEqual({[keys[0]]: JSON.stringify(expected)});
  });

  it('keeps both opaque identities when a newer tab already saved another request', () => {
    const current = { requestKey: checkoutId, checkoutId: null, quoted:true };
    writeRecovery(key, current);
    localStorage.setItem(old + '17', previous);
    sanitizeRegisteredCheckouts();
    expect(readRecovery(key)).toEqual(current);
    expect(unassignedRecoveries().map(readRecovery)).toEqual([expected]);
    expect(localStorage.getItem(old + '17')).toBeNull();
  });

  it.each(['{invalid', 'null', '[]', '{"requestKey":"synthetic contact","checkoutId":"invalid"}'])(
    'scrubs an unreadable draft and keeps a conservative barrier to another start (%#)', raw => {
      localStorage.setItem(old + '17', raw);
      sanitizeRegisteredCheckouts();
      sanitizeRegisteredCheckouts();
      const blocked = {requestKey:null, checkoutId:null, quoted:true};
      expect(contents(localStorage)).toEqual({[key]: JSON.stringify(blocked)});
      expect(readRecovery(key)).toEqual(blocked);
    });

  it('salvages valid correlation even when the legacy payload is unreadable', () => {
    localStorage.setItem(old + '17', JSON.stringify({requestKey, fingerprint:'{incomplete'}));
    sanitizeRegisteredCheckouts();
    expect(readRecovery(key)).toEqual({requestKey, checkoutId:null, quoted:true});
    localStorage.setItem(key, JSON.stringify({checkoutId, contact:'untrusted'}));
    expect(readRecovery(key)).toEqual({requestKey:null, checkoutId, quoted:true});
    expect(localStorage.getItem(key)).not.toContain('untrusted');
  });

  it('whitelists fields on write and refuses arbitrary strings as identifiers', () => {
    const polluted = {...expected, fingerprint, clientSecret:'unused'};
    writeRecovery(key, polluted);
    expect(localStorage.getItem(key)).toEqual(JSON.stringify(expected));
    expect(() => writeRecovery(key, {...expected, requestKey:'synthetic contact'})).toThrow();
    expect(() => recoveryKey(NaN)).toThrow();
    expect(localStorage.getItem(key)).toEqual(JSON.stringify(expected));
  });
});
