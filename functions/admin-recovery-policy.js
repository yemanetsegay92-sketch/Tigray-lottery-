'use strict';

function adminRecoveryEmailDecision(event,tenantId){
 if(!['PASSWORD_RESET','EMAIL_SIGN_IN'].includes(event?.emailType))return 'not-recovery';
 const name=typeof event.resource==='string'?event.resource:event.resource?.name;
 const scope=typeof name==='string'?name.match(/^projects\/[^/]+\/tenants\/([^/]+)$/)?.[1]:null;
 if(!scope)return 'unattributed';
 return scope===tenantId?'block-admin-tenant':'other-tenant';
}

function blocksPublicAdminEmail(event,tenantId){
 return adminRecoveryEmailDecision(event,tenantId)==='block-admin-tenant';
}

module.exports={adminRecoveryEmailDecision,blocksPublicAdminEmail};
