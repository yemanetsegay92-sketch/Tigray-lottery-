'use strict';

// Retain only plausible fields. Never use the Telegram profile name as a submission.
const phonePattern = /(?<![\d+])(?:(?:\+|00)?251[\s().-]*(?:\(0\)[\s.-]*)?|0)[79](?:[ ().-]*\d){8}(?!\d)/gu;
const nameLabel = /^(?:full name|my name is|name|ሙሉእ ስም(?:ይ)?|ስመይ|ሽመይ|ስም|ሽም)(?=[\s:=፡፥፦-]|$)[\s:=፡፥፦-]*/iu;
const phoneLabel = /(?<!\p{L})(?:phone(?: number)?|tel(?:ephone)?|mobile|number|ቁጽሪ(?: ስልኪ)?|ቁፅሪ(?: ስልኪ)?|ተሌፎን|ሞባይል|ስልኪ ቁጽሪ|ስልኪ|ስልከይ)(?!\p{L})[\s:=፡፥፦-]*/iu;
const chatter = /^(?:hello|hey|hi|thanks?|thank|good|please|yes|no|okay|ok|dear|payment|paid|sent|receipt|can|could|here|this|that|what|where|how|you|i|we|my|the|is|it|send|see|check|lottery|ticket|test|attached|goodbye|sorry|meeting|see|call|give|tell|let|today|tomorrow|yesterday|do|did|are|am|will|just|all|nice|happy|great|alright|morning|night|ደሓን|ሰላም$|የቐንየለይ|ከመይ|ሰዲደ|በጃኻ|እወ|ኣይፋል)(?:\s|$)/iu;
const words = /^[\p{Script=Latin}\p{Script=Ethiopic}][\p{Script=Latin}\p{Script=Ethiopic}\p{M}'’.-]*(?: +[\p{Script=Latin}\p{Script=Ethiopic}][\p{Script=Latin}\p{Script=Ethiopic}\p{M}'’.-]*){0,4}$/u;

function parse(text) {
  const names = new Set(), phones = new Set(), flags = new Set();
  if (typeof text === 'string' && text.length <= 320) {
    const lines = text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu, '').split(/[\n,;|፣።]+/u);
    for (let line of lines) {
      line = line.trim().replace(/\s+/gu, ' ');
      if (!line) continue;
      const labelled = nameLabel.test(line);
      line = line.replace(nameLabel, '');
      const hasPhoneLabel = phoneLabel.test(line);
      const before = phones.size;
      line = line.replace(phonePattern, match => {
        const digits = match.replace(/\D/g, '');
        phones.add('0' + digits.slice(-9));
        return ' ';
      }).replace(phoneLabel, ' ').replace(/^[\s:፡፥፦=-]+|[\s:፡፥፦=-]+$/gu, '')
        .replace(/፡/gu, ' ').replace(/\s+/gu, ' ').replace(/ (እዩ|እየ)$/u, '');
      if (/\d/.test(line)) {
        if (hasPhoneLabel || /\d(?:[\s.-]*\d){6}/u.test(line)) flags.add('invalidPhone');
        continue;
      }
      if (hasPhoneLabel && before === phones.size && !phones.size) flags.add('invalidPhone');
      if (!line || (!labelled && chatter.test(line))) continue;
      if (line.length > 85 || !words.test(line) || !/^\p{L}/u.test(line) ||
          /[^\p{L}\p{M} .’'-]/u.test(line) || line.replace(/[^\p{L}]/gu, '').length < 2) {
        if (labelled) flags.add('unclearName');
        continue;
      }
      if (!labelled && line.split(' ').length>3 && phones.size===before) continue;
      if (!labelled && /\p{Script=Latin}/u.test(line) && line.split(' ').some(w=>/^\p{Ll}/u.test(w))) flags.add('unclearName');
      if (!labelled && (!line.includes(' ') || line.split(' ').length > 3)) {
        flags.add('unclearName');
      }
      names.add(line);
    }
  }
  return {names:[...names], phones:[...phones], flags:[...flags]};
}
module.exports = {parse};
