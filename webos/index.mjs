import {createAppProjectStore,mountBinaryStudio} from './binary-studio.mjs';
import manifest from './app.json' with {type:'json'};

const projectStore = createAppProjectStore({resource:manifest.id,name:manifest.name,maxBytes:128*1024*1024});

export function mount(host) {
  const view = mountBinaryStudio(host, {
    name:manifest.name, extension:manifest.extension, openExtensions:[manifest.extension],
    browserSession:true, scopedStorage:true, projectStore,
  });
  if (host.session().public.kind !== 'registered') return view;
  const controller = new AbortController();
  const dispose = view.dispose;
  view.dispose = () => { controller.abort(); dispose(); };
  view.ready.then(async () => {
    const context = await host.storage.workspaceFileContext();
    if (!context.valid() || controller.signal.aborted) return;
    const {installIncidentReports} = await import('./native/incident-reports.mjs');
    installIncidentReports(view,context,controller.signal,host);
    const {installRefundCases}=await import('./refund-cases.mjs');
    installRefundCases(view,context,controller.signal,'help-desk');
    const {installResidentRepairs} = await import('./resident-repairs.mjs');
    installResidentRepairs(view, context, controller.signal, 'resident');
    const {installEmergencyRelief} = await import('./emergency-relief.mjs');
    installEmergencyRelief(view,context,controller.signal,host);
    const {installCustomerDeliveries} = await import('./customer-deliveries.mjs');
    if (context.valid() && !controller.signal.aborted) installCustomerDeliveries(view,context,controller.signal,manifest.id);
    const {installTeamProjects} = await import('./team-projects.mjs');
    await installTeamProjects(view, context, controller.signal, manifest);
  }).catch(error => {
    if (!controller.signal.aborted && ![403,404].includes(error.status)) console.warn('Help Desk team controls unavailable.', error.message);
  });
  return view;
}
