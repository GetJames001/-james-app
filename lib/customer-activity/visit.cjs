'use strict';

const branch = 'qa/core-conversation-review-20261208';
function qaEnabled(env) {
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === branch &&
    /^james-isolated-qa-1bd8f93-[a-z0-9-]+-james-cb7a\.vercel\.app$/.test(env.VERCEL_URL || '');
}

function practiceVisit() {
  return {
    appointment: {id:'practice-visit', calendarId:'practice', title:'North Creek', location:'20 Example Way'},
    document: {
      customers: [
        {id:'practice-east', name:'North Creek', address:'10 Example Way'},
        {id:'practice-west', name:'North Creek', address:'20 Example Way'}
      ],
      activities: [
        {customerId:'practice-east', occurredAt:'2026-11-19T18:00:00Z', notes:'East site asked about a load test.'},
        {customerId:'practice-west', occurredAt:'2026-12-01T18:00:00Z', notes:'West site asked about generator filter lead times.'}
      ]
    }
  };
}

const normalized = text => typeof text === 'string' ? text.trim().replace(/\s+/g,' ').toLowerCase() : '';
function briefing(appointment, document) {
  if (!appointment || !['id','calendarId','title','location'].every(key => normalized(appointment[key]) && appointment[key].length <= 500))
    return {status:'appointment_details_required'};
  const address = normalized(appointment.location);
  const sites = document.customers.filter(site => normalized(site.address) === address);
  // A building can house multiple customers. Require both a unique match and the customer name.
  const matches = sites.filter(site => normalized(site.name) === normalized(appointment.title));
  if (matches.length !== 1) return {status:matches.length > 1 ? 'ambiguous_site' : 'site_unconfirmed'};
  const site = matches[0];
  const history = document.activities.filter(activity => activity.customerId === site.id)
    .sort((a,b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0,3)
    .map(({occurredAt,notes,nextAction,nextActionDue}) => ({occurredAt,notes,nextAction,nextActionDue}));
  return {status:'ready', visit:{calendarId:appointment.calendarId,appointmentId:appointment.id,
    customerId:site.id,customer:site.name,site:site.address}, history};
}

module.exports = {qaEnabled,practiceVisit,briefing};
