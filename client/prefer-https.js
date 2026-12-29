// Second lock behind server/private-access.js: never show a page that came over plain http from another device.
if (!window.isSecureContext) location.protocol = 'https:';
