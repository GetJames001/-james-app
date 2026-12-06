'use strict';

const { privateNoStore, requireAllowedHost } = require('../lib/auth');
const cookbookOcr = require('../lib/routes/cookbook-ocr');

module.exports = function cookbookOcrAsset(req, res) {
  res.setHeader('X-Application-Gateway', 'enforced');
  privateNoStore(res);
  if (!requireAllowedHost(req, res)) return;
  return cookbookOcr(req, res, req.query?.asset);
};
