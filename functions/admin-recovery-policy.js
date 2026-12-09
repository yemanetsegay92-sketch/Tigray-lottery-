'use strict';

function blocksPublicRecoveryEmail(event){
 return ['PASSWORD_RESET','EMAIL_SIGN_IN'].includes(event?.emailType);
}

module.exports={blocksPublicRecoveryEmail};
