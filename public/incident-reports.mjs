const title = 'Incident reports';
const maxPhotoBytes = 8 * 1024 * 1024;
const imageTypes = ['.jpg','.jpeg','.png','.webp'];

function node(tag, text) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  return element;
}

function field(label, control) {
  const wrapper = node('label',label);
  wrapper.className = 'staff-field';
  wrapper.append(control);
  return wrapper;
}

function input(limit, multiline = false) {
  const control = node(multiline ? 'textarea' : 'input');
  control.required = true;
  control.maxLength = limit;
  if (multiline) control.rows = 4;
  return control;
}

function choice(rows, label) {
  const control = node('select');
  control.required = true;
  control.add(new Option('Choose an option',''));
  rows.forEach((row,index) => control.add(new Option(label(row),String(index))));
  return control;
}

function section(name, ...parts) {
  const content = node('article');
  content.append(node('h4',name), ...parts);
  return content;
}

function time(stamp) {
  return new Date(stamp).toLocaleString();
}

export function installIncidentReports(studio, context, signal, host) {
  const launch = node('button',title);
  launch.type = 'button';
  launch.addEventListener('click',open,{signal});
  studio.element.querySelector('.binary-studio-tools').append(launch);

  function open() {
    if (!context.valid() || signal.aborted || studio.element.querySelector('dialog[open]')) return;
    const dialog = node('dialog'), header = node('header'), top = node('div');
    const status = node('p'), body = node('section'), close = node('button','Close');
    dialog.className = 'binary-studio-staff';
    dialog.setAttribute('aria-label',title);
    status.setAttribute('role','status');
    close.type = 'button';
    const end = () => dialog.close();
    close.onclick = end;
    top.append(node('h2',title),close);
    header.append(top,status);
    dialog.append(header,body);
    studio.element.append(dialog);
    dialog.showModal();
    signal.addEventListener('abort',end,{once:true});
    dialog.addEventListener('close',() => {
      signal.removeEventListener('abort',end);
      dialog.remove();
      if (!signal.aborted) launch.focus();
    },{once:true});

    const targets = new Map();
    function current() {
      if (!dialog.open || signal.aborted || !context.valid()) throw new DOMException('Incident reports closed.','AbortError');
    }
    async function call(command, values = {}) {
      current();
      const result = await context.files.request('incident-' + command,{resource:'help-desk',...values});
      current();
      return result;
    }
    function signed(command, values) {
      const key = JSON.stringify([command,values]);
      if (!targets.has(key)) targets.set(key,crypto.randomUUID());
      return call(command,{...values,target:targets.get(key)});
    }
    async function run(task) {
      if (body.inert || !dialog.open) return;
      body.inert = true;
      status.textContent = '';
      try { status.textContent = (await task()) ?? ''; }
      catch (error) {
        if (dialog.open && !signal.aborted && error.name !== 'AbortError') status.textContent = error.message;
      } finally { body.inert = false; }
    }
    function button(label, fn) {
      const control = node('button',label);
      control.type = 'button';
      control.onclick = () => run(fn);
      return control;
    }
    function form(name, controls, fn) {
      const box = node('form'), submit = node('button',name);
      submit.type = 'submit';
      box.append(...controls,submit);
      box.onsubmit = event => { event.preventDefault(); void run(fn); };
      return box;
    }

    async function directory() {
      const data = await call('list');
      body.replaceChildren();
      if (data.sites.length) body.append(button('Report incident',() => reportForm(data.sites)));
      if (!data.cases.length) body.append(node('p','No incident reports are available.'));
      for (const entry of data.cases) body.append(section(entry.title,
        node('p',entry.site + ' · ' + entry.location + ' · ' + time(entry.filedAt)),node('p',entry.status),
        button('Open incident',() => details(entry.id))));
    }

    function reportForm(sites) {
      const site = choice(sites,item => item.name);
      const subject = input(120), location = input(200), statement = input(4000,true);
      body.replaceChildren(button('All incident reports',directory),
        form('Sign original statement',[field('Incident site',site),field('Incident title',subject),
          field('Affected location',location),field('Original statement',statement)],async () => {
          const selected = sites[site.value];
          const entry = await signed('create',{business:selected.business,scope:selected.id,
            title:subject.value,location:location.value,statement:statement.value});
          await details(entry.id);
          return 'Statement signed.';
        }));
    }

    async function mutation(id, command, values, confirmation, nonce = true) {
      const args = {incident:id,...values};
      await (nonce ? signed(command,args) : call(command,args));
      await details(id);
      return confirmation;
    }

    async function addCaptured(id, task, file) {
      if (!file || file.size < 16 || file.size > maxPhotoBytes) throw Error('Choose a photo up to 8 MiB.');
      const suffix = /\.[a-z]+$/i.exec(file.name)?.[0]?.toLowerCase();
      if (!imageTypes.includes(suffix)) throw Error('Choose a JPEG, PNG or WebP original.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      current();
      const digest = Array.from(hash,byte => byte.toString(16).padStart(2,'0')).join('');
      const basename = file.name.slice(0,-suffix.length).replace(/[^a-z0-9_. -]/gi,'_').slice(0,72).trim() || 'Photo';
      const path = 'Incident ' + id.slice(0,8) + ' ' + digest.slice(0,16) + ' ' + basename + suffix;
      let receipt;
      try {
        receipt = await context.files.write(path,bytes,null,{signal});
      } catch (failure) {
        current();
        const saved = await context.files.version(path,{signal}).catch(() => null);
        if (saved?.sha256 !== digest) throw failure;
        receipt = saved;
      }
      current();
      if (receipt.sha256 !== digest || !receipt.acceptedRevision) throw Error('The saved photograph could not be verified.');
      return mutation(id,'attach',{task,path,revision:receipt.acceptedRevision},'Original photograph attached.');
    }

    function photoActions(id, task) {
      const chooser = node('input');
      chooser.type = 'file';
      chooser.required = true;
      chooser.accept = 'image/jpeg,image/png,image/webp';
      chooser.setAttribute('capture','environment');
      return [
        form('Attach photo',[field('Original photo',chooser)],() => addCaptured(id,task,chooser.files[0])),
        button('Attach photo from Files',async () => {
          const chosen = await host.storage.pickWorkspaceFile({extensions:imageTypes,signal});
          current();
          if (!chosen) return;
          const path = chosen.replace(/^\//,'');
          const file = await context.files.version(path,{signal});
          current();
          return mutation(id,'attach',{task,path,revision:file.acceptedRevision},'Original photograph attached.');
        }),
      ];
    }

    function originalPhoto(id, photo) {
      const card = section(photo.name,node('p','Original attached ' + time(photo.at)));
      const preview = node('div');
      card.append(button('View original photo',async () => {
        const original = await call('photo',{incident:id,photo:photo.id});
        const source = 'data:' + original.type + ';base64,' + original.data.replace(/\s/g,'');
        const img = node('img');
        img.alt = original.name;
        img.src = source;
        img.style.maxWidth = '100%';
        img.style.maxHeight = '55vh';
        const download = node('a','Download original');
        download.href = source;
        download.download = original.name;
        preview.replaceChildren(img,node('p','SHA-256 ' + original.sha256),download);
      }),preview);
      return card;
    }

    function followupCard(data, task) {
      const box = section('Follow-up · ' + task.name,node('p',task.instructions),node('p','Assigned ' + time(task.assignedAt)));
      if (task.canceledAt) box.append(node('p','Canceled ' + time(task.canceledAt)),node('p',task.reason));
      else if (task.signedAt) box.append(node('p','Signed ' + time(task.signedAt)),node('p',task.statement));
      else if (!data.releasedAt && task.mine) {
        const statement = input(4000,true);
        box.append(...photoActions(data.id,task.id),form('Sign follow-up statement',[field('Follow-up statement',statement)],() =>
          mutation(data.id,'respond',{task:task.id,statement:statement.value},'Follow-up statement signed.')));
      } else if (!data.releasedAt && data.role === 'reviewer') {
        const reason = input(2000,true);
        box.append(form('Cancel follow-up',[field('Cancellation reason',reason)],() =>
          mutation(data.id,'cancel',{task:task.id,reason:reason.value},'Follow-up canceled.',false)));
      }
      for (const photo of data.photos.filter(photo => photo.followup === task.id)) box.append(originalPhoto(data.id,photo));
      return box;
    }

    function reviewPanel(data) {
      const box = section('Case review');
      if (!data.routedAt) {
        if (data.role === 'supervisor' && data.choices.length) {
          const reviewer = choice(data.choices,row => row.name), note = input(2000,true);
          box.append(form('Route to case reviewer',[field('Designated reviewer',reviewer),field('Supervisor routing note',note)],() =>
            mutation(data.id,'route',{reviewer:data.choices[reviewer.value].id,note:note.value},'Incident routed to the reviewer.')));
        } else box.append(node('p','Awaiting supervisor routing.'));
        return box;
      }
      if (data.reviewer) box.append(node('p','Reviewer · ' + data.reviewer),node('p',data.routingNote));
      if (data.releasedAt || data.role !== 'reviewer') return box;
      if (data.workers.length) {
        const worker = choice(data.workers,row => row.name), instructions = input(2000,true);
        box.append(form('Assign follow-up',[field('Follow-up worker',worker),field('Follow-up instructions',instructions)],() =>
          mutation(data.id,'assign',{worker:data.workers[worker.value].id,instructions:instructions.value},'Follow-up assigned.')));
      }
      return box;
    }

    function releasePanel(data) {
      const box = section('Client summary');
      if (data.releasedAt) {
        box.append(node('p','Released ' + time(data.releasedAt)));
        if (data.clientTitle) box.append(node('h5',data.clientTitle),node('p',data.clientSummary));
        if (data.release?.acceptedAt) box.append(node('p','Accepted in Records'));
        return box;
      }
      if (data.role !== 'reviewer') return box;
      if (!data.clients.length) box.append(node('p','Choose an accepted customer relationship with Records access.'));
      else if (data.followups.some(task => !task.signedAt && !task.canceledAt)) {
        box.append(node('p','Complete or cancel the remaining follow-up before release.'));
      } else {
        const client = choice(data.clients,row => row.name), clientTitle = input(120), summary = input(4000,true);
        box.append(form('Approve and send summary',[field('Client account',client),field('Client-facing title',clientTitle),
          field('Approved client summary',summary)],() =>
          mutation(data.id,'release',{client:data.clients[client.value].id,title:clientTitle.value,summary:summary.value},
            'Approved summary sent to the client in Records.')));
      }
      return box;
    }

    async function details(id) {
      const data = await call('open',{incident:id});
      body.replaceChildren(button('All incident reports',directory),button('Refresh incident',() => details(id)),
        node('h3',data.title),node('p',data.site + ' · ' + data.location),
        section('Original statement',node('p',data.reporter + ' · ' + time(data.filedAt)),node('p',data.statement)));
      const photos = section('Original photos');
      const initial = data.photos.filter(photo => photo.followup === null);
      if (!initial.length) photos.append(node('p','No photos attached.'));
      for (const photo of initial) photos.append(originalPhoto(id,photo));
      if (data.reportingWorker && !data.releasedAt) photos.append(...photoActions(id,null));
      body.append(photos,reviewPanel(data));
      for (const task of data.followups) body.append(followupCard(data,task));
      body.append(releasePanel(data));
    }

    run(directory);
  }
}
