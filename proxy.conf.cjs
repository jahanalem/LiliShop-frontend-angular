// Preserve the browser's Host and Origin for checkout and secure guest cookies.
const api = { target: 'https://localhost:6001', secure: true, changeOrigin: false };

module.exports = {
  '/api/**': { ...api, ws: true },
  '^/(?:payments/return|checkout/payment-return)(?:[/?]|$)': {
    ...api,
    bypass(req, res) {
      delete req.headers.referer;
      if (req.url === '/checkout/payment-return') {
        // Angular overwrites configured Cache-Control when serving index.html.
        // Match PaymentReturn's headers at send time, only on the clean landing.
        const writeHead = res.writeHead;
        res.writeHead = function (...args) {
          this.setHeader('Cache-Control', 'no-store');
          this.setHeader('Referrer-Policy', 'no-referrer');
          return writeHead.apply(this, args);
        };
        return req.url;
      }
      // Discard all provider parameters before the API's fixed 303 redirect.
      req.url = '/payments/return';
    },
  },
};
