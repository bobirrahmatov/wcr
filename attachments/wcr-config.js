/* WCR page IDs supplied by the user. The native adapter verifies both pages
 * and derives their space key from the landing page before catalogue access.
 * An explicit window.WCR_CONFIG set before this script takes precedence. */
(function (root) {
  'use strict';
  if (root.WCR_CONFIG) return;
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(root.location.hostname);
  root.WCR_CONFIG = local
    ? { adapter: 'local', endpoint: '/api/wcr/catalogue' }
    : { adapter: 'confluence', basePath: '/confluence', landingPageId: '3554992309', attachmentPageId: '3460607890', spaceKey: '', fileName: 'wcr-resources.json' };
})(window);
