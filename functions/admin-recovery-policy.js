'use strict';

function blocksPublicAdminEmail(event,tenantId){
 if(!tenantId)return false;
 const resourceTenant=String(event.resource||'').match(/\/tenants?\/([^/]+)$/)?.[1];
 return (event.data?.tenantId===tenantId||resourceTenant===tenantId)&&
  ['PASSWORD_RESET','EMAIL_SIGN_IN'].includes(event.emailType);
}

module.exports={blocksPublicAdminEmail};
