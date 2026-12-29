/* Softcreation Proposal Studio — Vanilla JS Application */
(function () {
  const DB = window.SPS_DB;
  const SESSION_KEY = 'sps_session_user_id';

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
  const money = n => Number(n || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = n => Number(n) || 0;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const statusLabel = {
    pending: 'Pending',
    draft: 'In progress',
    submitted: 'Submitted',
    revision: 'Returned',
    approved: 'Approved'
  };
  const done = t => ['submitted', 'approved'].includes(t.status);
  const eligible = s => s.tasks.filter(t => t.required).length > 0 && s.tasks.filter(t => t.required).every(t => done(t) && t.assignee);

  const matTypes = ['Thermal Transfer', 'Eco Direct Thermal', 'Direct Thermal Top', 'ELP Hybrid', 'BOPP', 'PVC', 'Other'];
  const blankMaterial = () => ({
    id: uid(),
    sku: '',
    material: 'Thermal Transfer',
    width: 55,
    height: 55,
    ups: 1,
    gapX: 3,
    gapY: 2.75,
    edge: 0,
    web: '',
    length: 60,
    labels: '',
    rolls: '',
    waste: 5,
    rate: ''
  });

  function calcMaterial(m) {
    const cols = Math.max(1, num(m.ups));
    const pitch = num(m.height) + num(m.gapY);
    const width = num(m.web) || num(m.width) * cols + Math.max(0, cols - 1) * num(m.gapX) + num(m.edge) * 2;
    const length = num(m.length) || Math.ceil(num(m.labels) / cols) * pitch / 1000;
    const net = (width / 1000) * length;
    const gross = net * (1 + num(m.waste) / 100);
    return {
      width,
      length,
      net,
      gross,
      total: gross * num(m.rolls),
      cost: gross * num(m.rolls) * num(m.rate)
    };
  }

  function calcWC(w) {
    const ar = num(w.sales) * num(w.creditPct) / 100 * num(w.dso) / 30;
    const inv = num(w.cost) * num(w.dio) / 30;
    const ap = num(w.purchases) * num(w.dpo) / 30;
    const buffer = num(w.expense) * num(w.buffer);
    const contingency = num(w.contingency);
    const need = ar + inv - ap + buffer + contingency;
    const requested = Math.max(0, need - num(w.available));
    const interest = requested * num(w.rate) / 100 / 12;
    return { ar, inv, ap, buffer, need, requested, interest };
  }

  const wcFields = [
    ['Monthly total sales (LKR)', 'sales', 'Net of VAT if appropriate; use consistent basis.'],
    ['Credit sales share (%)', 'creditPct', 'Only credit sales contribute to estimated receivables.'],
    ['Collection days (DSO)', 'dso', 'Actual expected collection days.'],
    ['Monthly inventory cost / COGS (LKR)', 'cost', 'Use cash inventory cost consistent with stock days.'],
    ['Inventory holding days (DIO)', 'dio', 'Raw material plus finished inventory days, without overlap.'],
    ['Monthly credit purchases (LKR)', 'purchases', 'Purchases on supplier credit, not all costs.'],
    ['Supplier payment days (DPO)', 'dpo', 'Actual weighted supplier credit period.'],
    ['Monthly additional cash operating costs (LKR)', 'expense', 'Avoid costs already represented in inventory cash cost.'],
    ['Operating cash buffer (months)', 'buffer', 'Additional liquidity reserve; justify to bank.'],
    ['Available working capital / cash (LKR)', 'available', 'Only unrestricted funds and committed capacity available for this need.'],
    ['Additional justified contingency (LKR)', 'contingency', 'Document amount; do not double count.'],
    ['Indicative annual interest (%)', 'rate', 'Not a bank quote. Optional for interest illustration.']
  ];

  const matFields = [
    ['Label width (mm)', 'width'],
    ['Label height (mm)', 'height'],
    ['Across web (UPS)', 'ups'],
    ['Across gap (mm)', 'gapX'],
    ['Feed gap (mm)', 'gapY'],
    ['Edge trim per side (mm)', 'edge'],
    ['Actual source web width (mm)', 'web'],
    ['Finished roll length (m)', 'length'],
    ['Labels per roll (alternative)', 'labels'],
    ['Monthly finished rolls', 'rolls'],
    ['Waste allowance (%)', 'waste'],
    ['Material cost (LKR/m²)', 'rate']
  ];

  function download(name, data, type = 'text/plain') {
    const a = document.createElement('a');
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function iconChar(name) {
    const icons = {
      dashboard: '▦',
      tasks: '✓',
      outline: '☷',
      users: '♙',
      materials: '▤',
      cash: '₨',
      draft: '▧',
      settings: '⚙',
      audit: '◷'
    };
    return icons[name] || '•';
  }

  function badgeHtml(status) {
    return `<span class="badge ${esc(status)}">${esc(statusLabel[status] || status)}</span>`;
  }

  // Global App State
  const appState = {
    s: null,
    meId: '',
    page: 'dashboard',
    mobile: false,
    err: '',
    filter: { q: '', dept: 'All', status: 'All' },
    matQuery: '',
    draftView: 'edit',
    wcLocal: null,
    toastTimer: null
  };

  function notice(msg) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = `<div class="toast">${esc(msg)}</div>`;
    clearTimeout(appState.toastTimer);
    appState.toastTimer = setTimeout(() => { root.innerHTML = ''; }, 3500);
  }

  function getMe() {
    if (!appState.s || !appState.meId) return null;
    return appState.s.users.find(u => u.id === appState.meId && u.active) || null;
  }

  function getNav(me) {
    const admin = me?.role === 'admin';
    return [
      ['dashboard', admin ? 'Overview' : 'My overview'],
      ['tasks', admin ? 'All assignments' : 'My assignments'],
      ...(admin ? [['outline', 'Proposal structure'], ['users', 'People & departments']] : []),
      ...(admin || ['Production', 'Sales Coordination', 'Sales Management'].includes(me?.dept) ? [['materials', 'Material planner']] : []),
      ...(admin || me?.dept === 'Finance' ? [['cash', 'Working capital']] : []),
      ...(admin ? [['draft', 'Proposal draft'], ['audit', 'Activity log'], ['settings', 'Setup & backup']] : [])
    ];
  }

  async function logAction(action, details = '') {
    const me = getMe();
    const actor = me ? me.name : 'System';
    try {
      const entry = await DB.addAudit(actor, action, details);
      if (appState.s) {
        appState.s.audit = [entry, ...appState.s.audit].slice(0, 300);
      }
    } catch (_) {
      // Non-fatal if audit insert fails
    }
  }

  async function markStale() {
    if (appState.s?.draft && !appState.s.draft.stale) {
      appState.s.draft.stale = true;
      await DB.markDraftStale();
    }
  }

  function go(p) {
    appState.page = p;
    appState.mobile = false;
    appState.filter = { q: '', dept: 'All', status: 'All' };
    if (p === 'cash' && appState.s) {
      appState.wcLocal = { ...appState.s.wc };
    }
    render();
  }

  // Hydrate <img data-att-id="..."> elements from Supabase Storage
  function hydrateImages(container) {
    const s = appState.s;
    if (!s || !container) return;
    const allAtts = new Map();
    for (const t of s.tasks) for (const a of t.attachments || []) allAtts.set(a.id, a);
    if (s.draft?.sections) {
      for (const sec of s.draft.sections) for (const a of sec.files || []) allAtts.set(a.id, a);
    }
    container.querySelectorAll('img[data-att-id]').forEach(async img => {
      const id = img.getAttribute('data-att-id');
      const att = allAtts.get(id);
      if (!att || img.dataset.loaded === '1') return;
      img.dataset.loaded = '1';
      try {
        const url = await DB.getAttachmentObjectUrl(att);
        img.src = url;
      } catch (_) {
        img.alt = 'Image unavailable';
      }
    });
  }

  function attachmentsHtml(files, canRemove) {
    if (!files || !files.length) return `<div class="fileList"><span class="muted">No attachments yet</span></div>`;
    return `<div class="fileList">${files.map(f => {
      const isImg = (f.type || '').startsWith('image/');
      return `
        <div class="file" data-att-row="${esc(f.id)}">
          ${isImg ? `<img class="evidenceImage" data-att-id="${esc(f.id)}" alt="${esc(f.name)}">` : `<span class="fileGlyph">&#9639;</span>`}
          <div class="fileInfo">
            <b>${esc(f.name)}</b>
            <small>${Math.round((f.size || 0) / 1024)} KB • ${esc(f.type || 'File')}</small>
          </div>
          <button type="button" class="link" data-att-dl="${esc(f.id)}">Download</button>
          ${canRemove ? `<button type="button" class="link danger" data-att-rm="${esc(f.id)}">Remove</button>` : ''}
        </div>
      `;
    }).join('')}</div>`;
  }

  function bindAttachmentButtons(container, files, onRemove) {
    container.querySelectorAll('[data-att-dl]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.getAttribute('data-att-dl');
        const f = files.find(x => x.id === id);
        if (!f) return;
        try {
          const blob = await DB.downloadAttachmentBlob(f);
          download(f.name, blob);
        } catch (ex) {
          notice('Download failed: ' + ex.message);
        }
      };
    });
    if (onRemove) {
      container.querySelectorAll('[data-att-rm]').forEach(btn => {
        btn.onclick = () => onRemove(btn.getAttribute('data-att-rm'));
      });
    }
    hydrateImages(container);
  }

  // ---- Modals ----
  function closeModal() {
    const root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
  }

  function openModal(title, bodyHtml, { wide = false } = {}) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modalBack" id="modal-backdrop">
        <div class="modal ${wide ? 'wide' : ''}" id="modal-box">
          <div class="modalHead">
            <h2>${esc(title)}</h2>
            <button type="button" class="iconBtn" id="modal-close" aria-label="Close">&times;</button>
          </div>
          <div id="modal-body" class="modalBody">${bodyHtml}</div>
        </div>
      </div>
    `;
    document.getElementById('modal-backdrop').onclick = e => { if (e.target.id === 'modal-backdrop') closeModal(); };
    document.getElementById('modal-close').onclick = closeModal;
    return document.getElementById('modal-body');
  }

  function openTaskModal(taskObj, isNew = false) {
    const s = appState.s;
    const me = getMe();
    const admin = isNew ? true : me.role === 'admin';
    let t = { ...taskObj, attachments: [...(taskObj.attachments || [])] };
    let busy = false;
    const locked = !admin && done(t);

    function renderTaskModal() {
      const secName = s.sections.find(a => a.id === t.sectionId)?.name || '';
      const html = `
        <div class="dialogTop">
          ${badgeHtml(t.status)}
          <span class="muted">${esc(secName)}</span>
        </div>
        ${admin ? `
          <div class="formGrid">
            <label class="field">
              <span>Main heading</span>
              <select id="td-section">
                ${s.sections.map(x => `<option value="${esc(x.id)}" ${x.id === t.sectionId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Subheading / task</span>
              <input id="td-title" value="${esc(t.title)}">
            </label>
            <label class="field">
              <span>Department</span>
              <select id="td-dept">
                ${s.departments.map(d => `<option value="${esc(d)}" ${d === t.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Individual owner</span>
              <select id="td-assignee">
                <option value="">Unassigned</option>
                ${s.users.filter(u => u.active).map(u => `<option value="${esc(u.id)}" ${u.id === t.assignee ? 'selected' : ''}>${esc(u.name + ' — ' + u.dept)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Deadline</span>
              <input id="td-due" type="date" value="${esc(t.due)}">
            </label>
            <label class="check">
              <input id="td-required" type="checkbox" ${t.required ? 'checked' : ''}> Required for generation
            </label>
          </div>
          <label class="field">
            <span>Instructions to assigned person</span>
            <textarea id="td-instruction" rows="3">${esc(t.instruction)}</textarea>
          </label>
        ` : `
          <div class="instruction">
            <b>What to submit</b>
            <p>${esc(t.instruction)}</p>
            <small>Due: ${esc(t.due || 'Not set')}</small>
          </div>
        `}
        ${!isNew ? `
          <label class="field">
            <span>Response / supporting explanation</span>
            <textarea id="td-text" rows="7" ${locked ? 'disabled' : ''} placeholder="Enter your findings, figures and explanations…">${esc(t.text)}</textarea>
            <small>Sinhala, English or mixed text is supported.</small>
          </label>
          <div class="cardHead">
            <h3>Supporting attachments</h3>
            ${!locked ? `<label class="btn upload">${busy ? 'Adding files…' : '+ Attach files'}<input id="td-files" type="file" multiple ${busy ? 'disabled' : ''}></label>` : ''}
          </div>
          <div id="td-att-wrap">${attachmentsHtml(t.attachments, !locked)}</div>
          ${admin ? `
            <label class="field">
              <span>Review comment / reason for revision</span>
              <textarea id="td-review" rows="3" placeholder="Explain changes or missing evidence…">${esc(t.review)}</textarea>
            </label>
          ` : (t.review ? `<div class="alert warn"><b>Administrator feedback</b><p>${esc(t.review)}</p></div>` : '')}
        ` : ''}
        <div class="actions end">
          ${admin && !isNew ? `<button type="button" class="btn danger" id="td-delete">Delete</button>` : ''}
          ${!locked ? `<button type="button" class="btn" id="td-save" ${busy ? 'disabled' : ''}>${isNew ? 'Create assignment' : 'Save changes'}</button>` : ''}
          ${!isNew && !locked ? `<button type="button" class="btn primary" id="td-submit" ${busy ? 'disabled' : ''}>Submit evidence</button>` : ''}
          ${admin && done(t) ? `
            <button type="button" class="btn warn" id="td-return">Return for revision</button>
            <button type="button" class="btn primary" id="td-approve">Approve</button>
          ` : ''}
        </div>
      `;

      const body = openModal(isNew ? 'Create subheading & assignment' : t.title, html, { wide: true });

      const syncInputs = () => {
        if (admin) {
          t.sectionId = body.querySelector('#td-section').value;
          t.title = body.querySelector('#td-title').value;
          t.due = body.querySelector('#td-due').value;
          t.required = body.querySelector('#td-required').checked;
          t.instruction = body.querySelector('#td-instruction').value;
        }
        if (!isNew) {
          t.text = body.querySelector('#td-text').value;
          if (admin) t.review = body.querySelector('#td-review').value;
        }
      };

      if (admin) {
        body.querySelector('#td-dept').onchange = e => {
          syncInputs();
          const v = e.target.value;
          if (v !== t.dept) {
            t.dept = v;
            const owner = s.users.find(u => u.id === t.assignee);
            if (!owner || owner.dept !== v) t.assignee = '';
            t.status = 'pending';
            renderTaskModal();
          }
        };
        body.querySelector('#td-assignee').onchange = e => {
          syncInputs();
          const v = e.target.value;
          if (v !== t.assignee) {
            t.assignee = v;
            t.status = 'pending';
            renderTaskModal();
          }
        };
      }

      if (!isNew) {
        const attWrap = body.querySelector('#td-att-wrap');
        bindAttachmentButtons(attWrap, t.attachments, async attId => {
          const att = t.attachments.find(f => f.id === attId);
          if (!att) return;
          try {
            syncInputs();
            await DB.deleteAttachment(att);
            t.attachments = t.attachments.filter(f => f.id !== attId);
            const orig = s.tasks.find(x => x.id === t.id);
            if (orig) orig.attachments = [...t.attachments];
            await markStale();
            renderTaskModal();
          } catch (ex) {
            notice('Could not remove attachment: ' + ex.message);
          }
        });

        const fileInput = body.querySelector('#td-files');
        if (fileInput) {
          fileInput.onchange = async e => {
            syncInputs();
            const files = [...e.target.files];
            if (!files.length) return;
            busy = true;
            renderTaskModal();
            try {
              for (const f of files) {
                if (f.size > 30 * 1024 * 1024) {
                  notice('Skipped ' + f.name + ' (over 30 MB)');
                  continue;
                }
                const att = await DB.uploadAttachment(t.id, f, me.name);
                t.attachments.push(att);
                const orig = s.tasks.find(x => x.id === t.id);
                if (orig) orig.attachments = [...t.attachments];
              }
              await markStale();
            } catch (ex) {
              notice('Attachment upload failed: ' + ex.message);
            } finally {
              busy = false;
              renderTaskModal();
            }
          };
        }
      }

      async function saveWithStatus(status) {
        syncInputs();
        if (!t.title.trim() || !t.sectionId || !t.dept) return notice('Heading, title and department are required.');
        if (status === 'submitted' && !t.text.trim() && !t.attachments.length) return notice('Add a response or attachment before submitting.');
        if (status === 'submitted' && !t.assignee) return notice('Allocate an owner before submitting.');
        if (status === 'revision' && !t.review.trim()) return notice('Add a review comment for the assigned user.');
        if (status === 'approved' && !done(t)) return notice('Submit the task before approving it.');

        const updatedTask = { ...t, status, updated: new Date().toISOString() };
        try {
          await DB.saveTask(updatedTask, s.deptRows, isNew);
          if (isNew) {
            s.tasks.push(updatedTask);
            await logAction('Created assignment: ' + updatedTask.title);
          } else {
            s.tasks = s.tasks.map(a => a.id === updatedTask.id ? updatedTask : a);
            await logAction('Updated task: ' + updatedTask.title);
          }
          await markStale();
          closeModal();
          render();
          notice(isNew ? 'Assignment created' : 'Task saved');
        } catch (ex) {
          notice('Save failed: ' + ex.message);
        }
      }

      const saveBtn = body.querySelector('#td-save');
      if (saveBtn) {
        saveBtn.onclick = () => {
          const nextStatus = isNew ? 'pending' : (done(t) ? t.status : (t.status === 'pending' && admin ? 'pending' : 'draft'));
          saveWithStatus(nextStatus);
        };
      }
      const subBtn = body.querySelector('#td-submit');
      if (subBtn) subBtn.onclick = () => saveWithStatus('submitted');
      const retBtn = body.querySelector('#td-return');
      if (retBtn) retBtn.onclick = () => saveWithStatus('revision');
      const appBtn = body.querySelector('#td-approve');
      if (appBtn) appBtn.onclick = () => saveWithStatus('approved');

      const delBtn = body.querySelector('#td-delete');
      if (delBtn) {
        delBtn.onclick = async () => {
          if (!confirm('Delete this assignment and its evidence?')) return;
          try {
            await DB.deleteTask(t);
            s.tasks = s.tasks.filter(x => x.id !== t.id);
            await markStale();
            await logAction('Deleted assignment', t.title);
            closeModal();
            render();
            notice('Assignment deleted');
          } catch (ex) {
            notice('Delete failed: ' + ex.message);
          }
        };
      }
    }

    renderTaskModal();
  }

  function openSectionModal(sec, isNew = false) {
    const s = appState.s;
    const hasTasks = !isNew && s.tasks.some(t => t.sectionId === sec.id);
    const body = openModal(isNew ? 'Add main heading' : 'Edit main heading', `
      <form id="sec-form">
        <label class="field">
          <span>Main heading</span>
          <input id="sec-name" required value="${esc(sec.name)}">
        </label>
        <label class="field">
          <span>Responsible department</span>
          <select id="sec-dept">
            ${s.departments.map(d => `<option value="${esc(d)}" ${d === sec.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
        </label>
        <div class="actions end">
          ${!isNew ? `<button type="button" class="btn danger" id="sec-del" ${hasTasks ? 'disabled' : ''}>Delete empty heading</button>` : ''}
          <button type="submit" class="btn primary">Save heading</button>
        </div>
      </form>
    `);

    body.querySelector('#sec-form').onsubmit = async e => {
      e.preventDefault();
      const next = {
        ...sec,
        name: body.querySelector('#sec-name').value.trim(),
        dept: body.querySelector('#sec-dept').value,
        sort_order: isNew ? s.sections.length + 1 : sec.sort_order,
        code: isNew ? String(s.sections.length + 1).padStart(2, '0') : sec.code
      };
      try {
        await DB.saveSection(next, s.deptRows, isNew);
        if (isNew) s.sections.push(next);
        else s.sections = s.sections.map(y => y.id === next.id ? next : y);
        await markStale();
        await logAction('Updated proposal structure', next.name);
        closeModal();
        render();
      } catch (ex) {
        notice('Save failed: ' + ex.message);
      }
    };

    const delBtn = body.querySelector('#sec-del');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm('Delete this empty heading?')) return;
        try {
          await DB.deleteSection(sec.id);
          s.sections = s.sections.filter(a => a.id !== sec.id);
          await markStale();
          await logAction('Deleted main heading', sec.name);
          closeModal();
          render();
        } catch (ex) {
          notice('Delete failed: ' + ex.message);
        }
      };
    }
  }

  function openUserModal(u, isNew = false) {
    const s = appState.s;
    const body = openModal(isNew ? 'Create user' : 'Edit user', `
      <form id="usr-form">
        <label class="field"><span>Full name</span><input id="u-name" required value="${esc(u.name)}"></label>
        <label class="field"><span>Username</span><input id="u-user" required value="${esc(u.username)}"></label>
        <label class="field">
          <span>${isNew ? 'Password' : 'New password (leave blank to keep current)'}</span>
          <input id="u-pass" type="password" ${isNew ? 'required' : ''} value="" placeholder="${isNew ? 'Enter password' : 'Leave blank to keep existing'}">
        </label>
        <label class="field">
          <span>Department</span>
          <select id="u-dept">
            ${['Unassigned', ...s.departments].map(d => `<option value="${esc(d)}" ${d === u.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Role</span>
          <select id="u-role">
            <option value="staff" ${u.role === 'staff' ? 'selected' : ''}>staff</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option>
          </select>
        </label>
        <label class="check"><input id="u-active" type="checkbox" ${u.active ? 'checked' : ''}> Account active</label>
        <div class="actions end">
          <button type="submit" class="btn primary">${isNew ? 'Create user' : 'Save user'}</button>
        </div>
      </form>
    `);

    body.querySelector('#usr-form').onsubmit = async e => {
      e.preventDefault();
      const newPass = body.querySelector('#u-pass').value;
      const next = {
        ...u,
        name: body.querySelector('#u-name').value.trim(),
        username: body.querySelector('#u-user').value.trim(),
        password: newPass || (isNew ? '' : u.password),
        dept: body.querySelector('#u-dept').value,
        role: body.querySelector('#u-role').value,
        active: body.querySelector('#u-active').checked
      };
      if (isNew && !next.password) return notice('Password is required for new users');
      if (s.users.some(a => a.id !== next.id && a.username.toLowerCase() === next.username.toLowerCase())) {
        return notice('Username already exists');
      }
      if (next.id === appState.meId && (!next.active || next.role !== 'admin')) {
        return notice('Your own administrator account must remain active.');
      }
      try {
        await DB.saveUser({ ...next, password: newPass }, s.deptRows, isNew);
        if (isNew) s.users.push(next);
        else s.users = s.users.map(a => a.id === next.id ? next : a);
        await logAction(isNew ? 'Created user: ' + next.name : 'Updated user: ' + next.name, newPass && !isNew ? 'Password updated' : '');
        closeModal();
        render();
        notice(isNew ? 'User created' : 'User saved');
      } catch (ex) {
        notice('Save failed: ' + ex.message);
      }
    };
  }

  function openResetPasswordModal(u) {
    const body = openModal('Reset password · ' + u.name, `
      <form id="rp-form">
        <p class="muted" style="margin-bottom:14px">Set a new password for <b>${esc(u.username)}</b>.</p>
        <label class="field">
          <span>New password</span>
          <input id="rp-pass" type="password" required placeholder="Enter new password">
        </label>
        <div class="actions end">
          <button type="submit" class="btn primary">Update password</button>
        </div>
      </form>
    `);
    body.querySelector('#rp-form').onsubmit = async e => {
      e.preventDefault();
      const pw = body.querySelector('#rp-pass').value;
      if (!pw) return notice('Enter a new password');
      try {
        await DB.patchUser(u.id, { password: pw });
        u.password = pw;
        await logAction('Reset password for: ' + u.name);
        closeModal();
        notice('Password updated for ' + u.name);
      } catch (ex) {
        notice('Password reset failed: ' + ex.message);
      }
    };
  }

  function openDepartmentModal() {
    const s = appState.s;
    const body = openModal('Add department', `
      <form id="dept-form">
        <label class="field"><span>Department name</span><input id="d-name" required></label>
        <button type="submit" class="btn primary">Add department</button>
      </form>
    `);
    body.querySelector('#dept-form').onsubmit = async e => {
      e.preventDefault();
      const d = body.querySelector('#d-name').value.trim();
      if (!d || s.departments.some(x => x.toLowerCase() === d.toLowerCase())) {
        return notice('Department already exists or is empty');
      }
      try {
        const row = await DB.addDepartment(d, s.deptRows.length + 1);
        s.deptRows.push(row);
        s.departments.push(row.name);
        await logAction('Added department: ' + d);
        closeModal();
        render();
      } catch (ex) {
        notice('Could not add department: ' + ex.message);
      }
    };
  }

  function openMaterialModal(matObj) {
    const s = appState.s;
    const isNew = !s.materials.some(x => x.id === matObj.id);
    const m = { ...matObj };
    const c0 = calcMaterial(m);

    const body = openModal('SKU material requirement', `
      <form id="mat-form">
        <div class="formGrid">
          <label class="field">
            <span>SKU / item code</span>
            <input id="m-sku" required value="${esc(m.sku)}" placeholder="e.g. 55x55 BOPP 1UP">
          </label>
          <label class="field">
            <span>Material</span>
            <select id="m-material">
              ${matTypes.map(t => `<option value="${esc(t)}" ${t === m.material ? 'selected' : ''}>${esc(t)}</option>`).join('')}
            </select>
          </label>
          ${matFields.map(([label, k]) => `
            <label class="field">
              <span>${esc(label)}</span>
              <input data-mk="${esc(k)}" type="number" min="${['width', 'height', 'ups'].includes(k) ? 1 : 0}" step="${['ups', 'rolls', 'labels'].includes(k) ? 1 : 'any'}" value="${esc(m[k])}">
            </label>
          `).join('')}
        </div>
        <div class="calcStrip" id="m-strip">
          <div><small>Source web</small><b id="ms-web">${c0.width.toFixed(2)} mm</b></div>
          <div><small>Gross area / roll</small><b id="ms-gross">${c0.gross.toFixed(3)} m²</b></div>
          <div><small>Monthly material</small><b id="ms-total">${c0.total.toFixed(2)} m²</b></div>
          <div><small>Estimated cost</small><b id="ms-cost">LKR ${money(c0.cost)}</b></div>
        </div>
        <div class="actions end">
          ${!isNew ? `<button type="button" class="btn danger" id="m-del">Delete</button>` : ''}
          <button type="submit" class="btn primary">Save SKU</button>
        </div>
      </form>
    `, { wide: true });

    const refreshStrip = () => {
      const c = calcMaterial(m);
      body.querySelector('#ms-web').textContent = c.width.toFixed(2) + ' mm';
      body.querySelector('#ms-gross').textContent = c.gross.toFixed(3) + ' m²';
      body.querySelector('#ms-total').textContent = c.total.toFixed(2) + ' m²';
      body.querySelector('#ms-cost').textContent = 'LKR ' + money(c.cost);
    };

    body.querySelector('#m-sku').oninput = e => { m.sku = e.target.value; };
    body.querySelector('#m-material').onchange = e => { m.material = e.target.value; };
    body.querySelectorAll('[data-mk]').forEach(inp => {
      inp.oninput = () => {
        m[inp.getAttribute('data-mk')] = inp.value;
        refreshStrip();
      };
    });

    const delBtn = body.querySelector('#m-del');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm('Delete this SKU variant?')) return;
        try {
          await DB.deleteMaterial(m.id);
          s.materials = s.materials.filter(x => x.id !== m.id);
          await markStale();
          await logAction('Updated material planner', 'Deleted ' + m.sku);
          closeModal();
          render();
        } catch (ex) {
          notice('Delete failed: ' + ex.message);
        }
      };
    }

    body.querySelector('#mat-form').onsubmit = async e => {
      e.preventDefault();
      if (!m.sku.trim() || !num(m.width) || !num(m.height) || !num(m.ups) || !num(m.rolls) || (!num(m.length) && !num(m.labels))) {
        return notice('Enter SKU, dimensions, UPS, monthly rolls and length or labels.');
      }
      const c = calcMaterial(m);
      const minWidth = num(m.width) * num(m.ups) + Math.max(0, num(m.ups) - 1) * num(m.gapX);
      if (c.width < minWidth) return notice('Actual web width is smaller than the label layout.');
      try {
        await DB.saveMaterial(m, isNew);
        if (isNew) s.materials.push(m);
        else s.materials = s.materials.map(x => x.id === m.id ? m : x);
        await markStale();
        await logAction('Updated material planner', m.sku);
        closeModal();
        render();
      } catch (ex) {
        notice('Save failed: ' + ex.message);
      }
    };
  }

  // ---- Actions ----
  async function generateDraft() {
    const s = appState.s;
    if (!eligible(s)) return;
    const d = {
      title: s.title,
      created: new Date().toISOString(),
      stale: false,
      company: s.company,
      bank: s.bank,
      period: s.period,
      sections: s.sections.map(sec => ({
        id: sec.id,
        name: sec.name,
        text: s.tasks.filter(t => t.sectionId === sec.id && done(t)).map(t => `${t.title}\n${t.text || '(See supporting attachment)'}`).join('\n\n'),
        files: s.tasks.filter(t => t.sectionId === sec.id && done(t)).flatMap(t => t.attachments.map(f => ({ ...f, task: t.title })))
      })),
      materialSnapshot: s.materials.map(m => ({ ...m, ...calcMaterial(m) })),
      wcSnapshot: { ...s.wc, ...calcWC(s.wc) }
    };
    try {
      await DB.saveDraft(d);
      s.draft = d;
      await logAction('Generated proposal draft');
      go('draft');
      notice('Draft generated; review all figures before release');
    } catch (ex) {
      notice('Could not generate draft: ' + ex.message);
    }
  }

  function outlineDownload() {
    const s = appState.s;
    const lines = [s.company, s.title, 'DATA COLLECTION OUTLINE', ''];
    s.sections.forEach((sec, i) => {
      lines.push(`${i + 1}. ${sec.name} — ${sec.dept}`);
      s.tasks.filter(t => t.sectionId === sec.id).forEach(t => {
        const owner = s.users.find(u => u.id === t.assignee)?.name || 'Unassigned';
        lines.push(`   • ${t.title} (${t.dept}; ${owner})\n     ${t.instruction}`);
      });
      lines.push('');
    });
    download('Softcreation_Proposal_Outline.txt', lines.join('\n'));
  }

  // ---- Page Renderers ----
  function renderLogin() {
    const root = document.getElementById('app');
    root.innerHTML = `
      <div class="loginPage">
        <div class="loginHero">
          <div class="brand">
            <span class="brandMark">S</span>
            <span>Softcreation <small>PROPOSAL STUDIO</small></span>
          </div>
          <div class="heroText">
            <div class="eyebrow">WORKING CAPITAL FINANCING</div>
            <h1>Build the case.<br>Bring the team together.</h1>
            <p>Collect evidence across departments, calculate material requirements, review progress and prepare a bank-ready proposal draft.</p>
            <div class="heroChips">
              <span>Department workflow</span>
              <span>Material planning</span>
              <span>Financial review</span>
            </div>
          </div>
          <div class="heroFoot">Internal project workspace · Supabase connected</div>
        </div>
        <div class="loginRight">
          <div class="loginBox">
            <div class="eyebrow">TEAM WORKSPACE</div>
            <h2>Welcome back</h2>
            <p class="muted">Sign in to your assigned work.</p>
            <form id="login-form">
              <label class="field">
                <span>Username</span>
                <input id="login-user" autocomplete="username" required placeholder="Enter username">
              </label>
              <label class="field">
                <span>Password</span>
                <input id="login-pass" type="password" autocomplete="current-password" required placeholder="Enter password">
              </label>
              <button class="btn primary block" type="submit" id="login-btn">Sign in</button>
            </form>
            <div class="demo">
              <b>Workspace access</b>
              <p>Admin: <code>yachitha</code> / <code>admin123</code></p>
              <p>Staff: username (e.g. <code>buddhika</code>) / <code>demo123</code></p>
              <button type="button" class="link" id="fill-admin">Fill admin login</button>
              <hr>
              <small>Internal multi-user workspace backed by Supabase. Change default passwords in People &amp; departments.</small>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('fill-admin').onclick = () => {
      document.getElementById('login-user').value = 'yachitha';
      document.getElementById('login-pass').value = 'admin123';
    };

    document.getElementById('login-form').onsubmit = async e => {
      e.preventDefault();
      const btn = document.getElementById('login-btn');
      const uname = document.getElementById('login-user').value;
      const pass = document.getElementById('login-pass').value;
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      try {
        const u = await DB.signIn(uname, pass);
        if (!u) {
          notice('Incorrect username or password');
          btn.disabled = false;
          btn.textContent = 'Sign in';
          return;
        }
        localStorage.setItem(SESSION_KEY, u.id);
        appState.meId = u.id;
        appState.s = await DB.loadWorkspace();
        appState.wcLocal = { ...appState.s.wc };
        appState.page = 'dashboard';
        notice('Signed in as ' + u.full_name);
        render();
      } catch (ex) {
        notice('Sign in failed: ' + ex.message);
        btn.disabled = false;
        btn.textContent = 'Sign in';
      }
    };
  }

  function renderDashboard(me, admin, myTasks, pending, total, complete, pct) {
    const s = appState.s;
    return `
      <div class="pageTitle">
        <div>
          <div class="eyebrow">PROJECT WORKSPACE</div>
          <h1>${admin ? 'Proposal command center' : 'Welcome, ' + esc(me.name)}</h1>
          <p>${admin ? 'Monitor evidence collection and financing proposal readiness.' : 'Complete the tasks assigned to you and submit supporting evidence.'}</p>
        </div>
        ${admin ? `<button class="btn primary" id="dash-manage">Manage proposal</button>` : ''}
      </div>
      <div class="metrics">
        <div class="card">
          <small>Required assignments</small>
          <strong>${admin ? total : myTasks.filter(t => t.required).length}</strong>
          <span class="muted">Evidence checklist</span>
        </div>
        <div class="card">
          <small>${admin ? 'Ready for compilation' : 'Submitted'}</small>
          <strong>${admin ? complete : myTasks.filter(done).length}</strong>
          <span class="muted">${admin ? pct + '% complete' : 'Completed work'}</span>
        </div>
        <div class="card">
          <small>${admin ? 'Outstanding' : 'Open assignments'}</small>
          <strong class="warnText">${admin ? pending.length : myTasks.filter(t => !done(t)).length}</strong>
          <span class="muted">Needs action</span>
        </div>
        <div class="card">
          <small>${admin ? 'Unallocated' : 'Returned for revision'}</small>
          <strong>${admin ? s.tasks.filter(t => !t.assignee).length : myTasks.filter(t => t.status === 'revision').length}</strong>
          <span class="muted">${admin ? 'Assign individual owners' : 'Review comments'}</span>
        </div>
      </div>
      ${admin ? `
        <div class="card readiness">
          <div>
            <h2>Proposal readiness</h2>
            <p>${eligible(s) ? 'All required assignments are submitted. Generate a draft for management review.' : 'Every required assignment must be allocated and submitted before generation.'}</p>
            <div class="progress"><i style="width:${pct}%"></i></div>
            <small>${complete} of ${total} required assignments ready</small>
          </div>
          <button class="btn primary" id="dash-gen" ${eligible(s) ? '' : 'disabled'}>Generate draft</button>
        </div>
      ` : ''}
      <div class="split">
        <div class="card">
          <div class="cardHead">
            <h2>${admin ? 'Department progress' : 'My next actions'}</h2>
            <button class="btn ghost" id="dash-view-tasks">View assignments →</button>
          </div>
          ${admin ? s.departments.map(d => {
            const t = s.tasks.filter(x => x.dept === d && x.required);
            const c = t.filter(x => done(x) && x.assignee).length;
            const dp = t.length ? Math.round(c / t.length * 100) : 0;
            return `
              <div class="deptRow">
                <div><b>${esc(d)}</b><small>${c}/${t.length} ready</small></div>
                <div class="progress mini"><i style="width:${t.length ? (c / t.length * 100) : 0}%"></i></div>
                <span>${dp}%</span>
              </div>
            `;
          }).join('') : (myTasks.filter(t => !done(t)).length ? myTasks.filter(t => !done(t)).map(t => `
            <div class="simpleRow">
              <span><b>${esc(t.title)}</b><small>${esc(t.due || 'No deadline')}</small></span>
              <button class="btn ghost" data-open-task="${esc(t.id)}">Open</button>
            </div>
          `).join('') : `<p class="muted">No pending assignments. Check with your administrator.</p>`)}
        </div>
        <div class="card">
          <h2>${admin ? 'Outstanding evidence' : 'Your workspace'}</h2>
          ${admin ? (pending.slice(0, 7).map(t => `
            <div class="simpleRow">
              <span><b>${esc(t.title)}</b><small>${esc(s.users.find(u => u.id === t.assignee)?.name || 'Unassigned')} · ${esc(t.dept)}</small></span>
              ${badgeHtml(t.status)}
            </div>
          `).join('') + (pending.length > 7 ? `<button class="btn ghost" id="dash-all-out">View all ${pending.length} outstanding →</button>` : '')) : `
            <p class="muted">Your department determines which planning modules are available. Ask your administrator if access needs to change.</p>
            <button class="btn" id="dash-my-tasks">My assignments</button>
          `}
        </div>
      </div>
    `;
  }

  function renderTasksPage(title, admin, myTasks) {
    const s = appState.s;
    const f = appState.filter;
    const filtered = myTasks.filter(t =>
      (f.dept === 'All' || t.dept === f.dept) &&
      (f.status === 'All' || t.status === f.status) &&
      `${t.title} ${t.dept} ${s.users.find(u => u.id === t.assignee)?.name || ''}`.toLowerCase().includes(f.q.toLowerCase())
    );
    return `
      <div class="pageTitle">
        <div>
          <h1>${esc(title)}</h1>
          <p>${admin ? 'Allocate responsibilities, review submissions and return incomplete evidence.' : 'Open a task to add your response and supporting documents.'}</p>
        </div>
        ${admin ? `<button class="btn primary" id="tasks-new">+ New assignment</button>` : ''}
      </div>
      <div class="card">
        <div class="filters">
          <input id="f-q" placeholder="Search title, owner or department…" value="${esc(f.q)}">
          ${admin ? `
            <select id="f-dept">
              ${['All', ...s.departments].map(d => `<option value="${esc(d)}" ${f.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
            </select>
          ` : ''}
          <select id="f-status">
            <option value="All" ${f.status === 'All' ? 'selected' : ''}>All</option>
            ${Object.keys(statusLabel).map(k => `<option value="${esc(k)}" ${f.status === k ? 'selected' : ''}>${esc(statusLabel[k])}</option>`).join('')}
          </select>
        </div>
        <div class="tableWrap">
          <table>
            <thead>
              <tr>
                <th>Assignment / section</th>
                <th>Department</th>
                <th>Owner</th>
                <th>Due date</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="tasks-tbody">
              ${filtered.map(t => {
                const secName = s.sections.find(a => a.id === t.sectionId)?.name || 'No section';
                const owner = s.users.find(u => u.id === t.assignee)?.name;
                return `
                  <tr>
                    <td><b>${esc(t.title)}</b><small>${esc(secName)} · ${t.required ? 'Required' : 'Optional'}</small></td>
                    <td>${esc(t.dept)}</td>
                    <td>${owner ? esc(owner) : `<span class="warnText">Unassigned</span>`}</td>
                    <td>${esc(t.due || '—')}</td>
                    <td>${badgeHtml(t.status)}</td>
                    <td><button class="btn ghost" data-open-task="${esc(t.id)}">Open →</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${myTasks.length === 0 ? `<p class="empty">No assignments have been allocated yet.</p>` : ''}
      </div>
    `;
  }

  function renderOutlinePage() {
    const s = appState.s;
    return `
      <div class="pageTitle">
        <div>
          <h1>Proposal structure</h1>
          <p>Maintain main headings, subheadings and their data collection instructions.</p>
        </div>
        <div class="actions">
          <button class="btn" id="out-export">Export outline</button>
          <button class="btn primary" id="out-new">+ Main heading</button>
        </div>
      </div>
      ${s.sections.map((sec, i) => {
        const list = s.tasks.filter(t => t.sectionId === sec.id);
        return `
          <div class="card sectionCard">
            <div class="sectionHead">
              <span class="sectionNumber">${String(i + 1).padStart(2, '0')}</span>
              <div>
                <h2>${esc(sec.name)}</h2>
                <small>${esc(sec.dept)} · ${list.length} subheadings</small>
              </div>
              <div class="actions">
                <button class="btn ghost" data-edit-sec="${esc(sec.id)}">Edit</button>
                <button class="btn" data-add-sub="${esc(sec.id)}">+ Subheading</button>
              </div>
            </div>
            ${list.map(t => `
              <div class="outlineTask">
                <div>
                  <b>${esc(t.title)}</b>
                  <p>${esc(t.instruction)}</p>
                  <small>${esc(t.dept)} · ${esc(s.users.find(u => u.id === t.assignee)?.name || 'Unassigned')}</small>
                </div>
                ${badgeHtml(t.status)}
                <button class="btn ghost" data-open-task="${esc(t.id)}">Manage</button>
              </div>
            `).join('')}
          </div>
        `;
      }).join('')}
    `;
  }

  function renderUsersPage() {
    const s = appState.s;
    return `
      <div class="pageTitle">
        <div>
          <h1>People &amp; departments</h1>
          <p>Set the correct department for each team member, then allocate assignments.</p>
        </div>
        <button class="btn primary" id="usr-new">+ New user</button>
      </div>
      <div class="split">
        <div class="card">
          <div class="cardHead">
            <h2>Departments</h2>
            <button class="btn ghost" id="dept-new">+ Add</button>
          </div>
          ${s.departments.map(d => `
            <div class="simpleRow">
              <b>${esc(d)}</b>
              <span class="muted">${s.users.filter(u => u.dept === d).length} people</span>
            </div>
          `).join('')}
        </div>
        <div class="card">
          <h2>Access model</h2>
          <p>Admin controls assignments, review, draft and users. Staff access their own assignments. Passwords and roles are stored in the Supabase <code>sps_users</code> table for internal coordination.</p>
          <p class="muted">Staff department assignments are intentionally unset until you confirm the actual roles. The two Sachini entries are temporarily numbered.</p>
        </div>
      </div>
      <div class="card">
        <div class="tableWrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Username</th><th>Department</th><th>Role</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              ${s.users.map(u => `
                <tr>
                  <td><b>${esc(u.name)}</b></td>
                  <td>${esc(u.username)}</td>
                  <td>${esc(u.dept)}</td>
                  <td>${esc(u.role)}</td>
                  <td><span class="badge ${u.active ? 'approved' : 'pending'}">${u.active ? 'Active' : 'Inactive'}</span></td>
                  <td>
                    <div class="actions">
                      <button class="btn ghost" data-edit-usr="${esc(u.id)}">Edit</button>
                      <button class="btn ghost" data-reset-pw="${esc(u.id)}">Reset password</button>
                      <button class="btn ghost ${u.active ? 'danger' : ''}" data-toggle-usr="${esc(u.id)}" ${u.id === appState.meId ? 'disabled title="Cannot deactivate your own account"' : ''}>${u.active ? 'Deactivate' : 'Activate'}</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderMaterialsPage(canEdit) {
    const s = appState.s;
    const rows = s.materials.map(x => ({ ...x, ...calcMaterial(x) }));
    const groups = matTypes.map(name => ({ name, rows: rows.filter(x => x.material === name) })).filter(g => g.rows.length);
    const total = rows.reduce((v, r) => v + r.total, 0);
    const cost = rows.reduce((v, r) => v + r.cost, 0);
    const filtered = rows.filter(r => (r.sku + ' ' + r.material).toLowerCase().includes(appState.matQuery.toLowerCase()));

    return `
      <div class="pageTitle">
        <div>
          <h1>Material planner</h1>
          <p>Convert label demand into source material area and estimated monthly purchasing value.</p>
        </div>
        <div class="actions">
          <button class="btn" id="mat-export">Export CSV</button>
          ${canEdit ? `
            <button class="btn" id="mat-template">CSV template</button>
            <label class="btn upload">Import CSV<input id="mat-import" type="file" accept=".csv,text/csv"></label>
            <button class="btn primary" id="mat-add">+ Add SKU variant</button>
          ` : ''}
        </div>
      </div>
      <div class="alert info">Each material and UPS combination is a separate SKU variant. Use actual source width and consumed roll length when known. Do not count both a finished roll's length and label count; length takes precedence. Confirm yield with Production.</div>
      <div class="metrics three">
        <div class="card"><small>SKU variants</small><strong>${rows.length}</strong></div>
        <div class="card"><small>Monthly material demand</small><strong>${total.toLocaleString('en-LK', { maximumFractionDigits: 2 })} <small>m²</small></strong></div>
        <div class="card"><small>Estimated material spend</small><strong>LKR ${money(cost)}</strong></div>
      </div>
      <div class="split">
        <div class="card">
          <h2>Material breakdown</h2>
          ${groups.length ? groups.map(g => {
            const a = g.rows.reduce((v, x) => v + x.total, 0);
            const gCost = g.rows.reduce((v, x) => v + x.cost, 0);
            return `
              <div class="deptRow">
                <div><b>${esc(g.name)}</b><small>${a.toFixed(2)} m²</small></div>
                <div class="progress mini"><i style="width:${total ? (a / total * 100) : 0}%"></i></div>
                <span>${money(gCost)}</span>
              </div>
            `;
          }).join('') : `<p class="muted">Add a SKU variant to see the material mix.</p>`}
        </div>
        <div class="card">
          <h2>Calculation method</h2>
          <p>Net area = actual web width (m) × consumed length (m). Estimated requirement = net area × (1 + waste allowance %) × monthly rolls.</p>
          <p class="muted">If actual length is unknown: ceil(labels per roll ÷ UPS) × (height + feed gap) ÷ 1,000. If web width is unknown: width × UPS + inter-column gaps + edge trim.</p>
        </div>
      </div>
      <div class="card">
        <input id="mat-q" placeholder="Search SKU or material…" value="${esc(appState.matQuery)}" style="margin-bottom:14px">
        <div class="tableWrap">
          <table>
            <thead>
              <tr><th>SKU / material</th><th>Label size</th><th>UPS</th><th>Web / length</th><th>Rolls/mo.</th><th>m²/mo.</th><th>LKR/mo.</th><th></th></tr>
            </thead>
            <tbody id="mat-tbody">
              ${filtered.map(r => {
                const orig = s.materials.find(x => x.id === r.id);
                return `
                  <tr>
                    <td><b>${esc(r.sku)}</b><small>${esc(r.material)}</small></td>
                    <td>${esc(orig.width)} × ${esc(r.height)}</td>
                    <td>${esc(r.ups)}</td>
                    <td>${esc(r.width)} mm / ${r.length.toFixed(2)} m</td>
                    <td>${esc(r.rolls)}</td>
                    <td>${r.total.toFixed(2)}</td>
                    <td>${money(r.cost)}</td>
                    <td>${canEdit ? `<button class="btn ghost" data-edit-mat="${esc(r.id)}">Edit</button>` : ''}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${!rows.length ? `<p class="empty">No material demand entries. Add your first SKU variant.</p>` : ''}
      </div>
    `;
  }

  function renderWCPage(editable) {
    const s = appState.s;
    if (!appState.wcLocal) appState.wcLocal = { ...s.wc };
    const w = appState.wcLocal;
    const c = calcWC(w);
    const saved = JSON.stringify(w) === JSON.stringify(s.wc);

    return `
      <div class="pageTitle">
        <div>
          <h1>Working capital calculator</h1>
          <p>Estimate operating-cycle funding based on reviewed business assumptions.</p>
        </div>
        <button class="btn primary" id="wc-save" ${(!editable || saved) ? 'disabled' : ''}>${saved ? 'Saved assumptions' : 'Save assumptions'}</button>
      </div>
      <div class="alert warn"><b>Accounting loss ≠ cash shortage.</b> The reported approximate LKR 13 million audit loss must be verified against signed accounts. Receivables and supplier payables are balance-sheet items; calculate the facility from a reconciled cash-flow forecast, not simply from loss or total debt.</div>
      <div class="split wcLayout">
        <div class="card">
          <h2>Funding assumptions</h2>
          <div class="formGrid">
            ${wcFields.map(([label, k, hint]) => `
              <label class="field">
                <span>${esc(label)}</span>
                <input data-wc="${esc(k)}" type="number" min="0" ${k === 'creditPct' ? 'max="100"' : ''} step="any" value="${esc(w[k])}" ${editable ? '' : 'disabled'}>
                <small>${esc(hint)}</small>
              </label>
            `).join('')}
          </div>
        </div>
        <div>
          <div class="card cashResult" id="wc-result-card">
            <small>Indicative additional facility</small>
            <h1 id="wc-req">LKR ${money(c.requested)}</h1>
            <p>Planning estimate · not a bank approval</p>
            <div class="resultRow"><span>Estimated receivables</span><b id="wc-ar">${money(c.ar)}</b></div>
            <div class="resultRow"><span>Estimated inventory funding</span><b id="wc-inv">${money(c.inv)}</b></div>
            <div class="resultRow"><span>Less: supplier credit</span><b id="wc-ap">(${money(c.ap)})</b></div>
            <div class="resultRow"><span>Operating cash reserve</span><b id="wc-buf">${money(c.buffer)}</b></div>
            <div class="resultRow"><span>Contingency</span><b id="wc-cont">${money(w.contingency)}</b></div>
            <div class="resultRow total"><span>Gross funding gap</span><b id="wc-need">${money(c.need)}</b></div>
            <div class="resultRow"><span>Less: available funds</span><b id="wc-avail">(${money(w.available)})</b></div>
            <div class="resultRow"><span>Indicative monthly interest only</span><b id="wc-int">${money(c.interest)}</b></div>
          </div>
          <div class="card" id="wc-sens-card">
            <h2>Credit term sensitivity</h2>
            ${[7, 30, 40, 60, 90].map(d => `
              <div class="resultRow"><span>${d} collection days</span><b data-dso="${d}">LKR ${money(calcWC({ ...w, dso: d }).requested)}</b></div>
            `).join('')}
            <p class="muted">All other assumptions held constant. Confirm actual receivable ageing, bad debts, existing debt repayments and new loan repayment using a monthly cash-flow forecast.</p>
          </div>
        </div>
      </div>
      <div class="card">
        <h2>Model notes</h2>
        <p>Receivables = monthly credit sales × collection days ÷ 30. Inventory = monthly inventory cost × stock days ÷ 30. Payables = monthly supplier credit purchases × payment days ÷ 30. Funding gap = receivables + inventory − payables + cash operating buffer + contingency − available funds.</p>
        <p class="muted">Blank inputs are treated as zero. No credit decision or loan amount should be made from incomplete assumptions. Existing overdue obligations and taxes require separate cash-flow modelling.</p>
      </div>
    `;
  }

  function renderDraftPage(pending) {
    const s = appState.s;
    const d = s.draft;
    const isEligible = eligible(s);
    const view = appState.draftView;

    return `
      <div class="pageTitle noPrint">
        <div>
          <h1>Proposal draft</h1>
          <p>Compile submitted responses and review the editable bank proposal before release.</p>
        </div>
        <div class="actions">
          <button class="btn" id="dr-gen" ${isEligible ? '' : 'disabled'}>${d ? 'Regenerate' : 'Generate draft'}</button>
          ${d ? `<button class="btn primary" id="dr-print" ${(!isEligible || d.stale) ? 'disabled' : ''}>Print / Save PDF</button>` : ''}
        </div>
      </div>
      ${!isEligible ? `
        <div class="card noPrint">
          <h2>Generation locked</h2>
          <p>${pending.length} required assignment(s) still lack an owner or submitted evidence.</p>
          ${pending.map(t => `
            <div class="simpleRow">
              <span><b>${esc(t.title)}</b><small>${esc(s.users.find(u => u.id === t.assignee)?.name || 'Unassigned')} · ${esc(t.dept)}</small></span>
              ${badgeHtml(t.status)}
            </div>
          `).join('')}
        </div>
      ` : ''}
      ${d ? `
        ${d.stale ? `<div class="alert warn noPrint">Source evidence or assumptions changed. Regenerate and review before PDF export.</div>` : ''}
        <div class="draftTools noPrint">
          <div class="tabs">
            <button id="tab-edit" class="${view === 'edit' ? 'selected' : ''}">Edit draft</button>
            <button id="tab-prev" class="${view === 'preview' ? 'selected' : ''}">Preview</button>
          </div>
          <div class="actions">
            <button class="btn" id="dr-prompt">Export AI prompt</button>
            <button class="btn" id="dr-ai" ${!s.endpoint ? 'disabled' : ''}>Refine with AI</button>
          </div>
        </div>
        ${view === 'edit' ? `
          <div class="noPrint" id="dr-editor">
            <div class="alert info">Draft is a structured compilation, not an AI-authored or audited bank proposal. Use the optional approved AI endpoint or export a prompt; independently verify all numbers. Attachments appear as evidence references; image attachments also appear in PDF preview.</div>
            <div class="card">
              <label class="field"><span>Document title</span><input id="dr-title" value="${esc(d.title)}"></label>
              <label class="field"><span>Bank / branch</span><input id="dr-bank" value="${esc(d.bank || '')}"></label>
            </div>
            ${d.sections.map((sec, i) => `
              <div class="card">
                <h2>${i + 1}. ${esc(sec.name)}</h2>
                <textarea data-dr-sec="${esc(sec.id)}" rows="8">${esc(sec.text)}</textarea>
                ${attachmentsHtml(sec.files, false)}
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="paper ${view === 'edit' ? 'printOnly' : ''}" id="dr-paper">
          <div class="cover">
            <div class="docBrand"><span class="brandMark">S</span>${esc(d.company)}</div>
            <div class="docRule"></div>
            <div class="eyebrow">FINANCING PROPOSAL · DRAFT</div>
            <h1 id="paper-title">${esc(d.title)}</h1>
            <p id="paper-bank">Prepared for ${esc(d.bank || '[Bank / branch to be confirmed]')}</p>
            <p>Financial period: ${esc(s.period)}</p>
            <p class="muted">Prepared ${esc(new Date(d.created).toLocaleDateString('en-LK'))}</p>
            <div class="docNotice">Confidential • Management review required before external submission</div>
          </div>
          <div class="docBody">
            <h2>Contents</h2>
            ${d.sections.map((sec, i) => `<p>${i + 1}. ${esc(sec.name)}</p>`).join('')}
            ${d.sections.map((sec, i) => `
              <section class="docSection">
                <h2>${i + 1}. ${esc(sec.name)}</h2>
                <div class="docText" data-paper-sec="${esc(sec.id)}">${esc(sec.text || 'No narrative submitted; consult supporting evidence.')}</div>
                ${sec.files?.length ? `
                  <div>
                    <h3>Supporting evidence</h3>
                    ${sec.files.map(f => `
                      <div class="docFile">
                        <b>${esc(f.name)}</b> — ${esc(f.task)}
                        ${(f.type || '').startsWith('image/') ? `<img class="evidenceImage" data-att-id="${esc(f.id)}" alt="${esc(f.name)}">` : ''}
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </section>
            `).join('')}
            <section class="docSection">
              <h2>Appendix A · Material demand estimate</h2>
              <div class="tableWrap">
                <table>
                  <thead><tr><th>SKU / material</th><th>Rolls/mo.</th><th>Area m²/mo.</th><th>Cost LKR</th></tr></thead>
                  <tbody>
                    ${(d.materialSnapshot || []).map(r => `
                      <tr>
                        <td>${esc(r.sku)} · ${esc(r.material)}</td>
                        <td>${esc(r.rolls)}</td>
                        <td>${Number(r.total || 0).toFixed(2)}</td>
                        <td>${money(r.cost)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
              ${!(d.materialSnapshot || []).length ? `<p>No planner data entered.</p>` : ''}
            </section>
            <section class="docSection">
              <h2>Appendix B · Working capital model snapshot</h2>
              ${wcFields.map(([label, k]) => `
                <div class="resultRow">
                  <span>${esc(label)}</span>
                  <b>${d.wcSnapshot[k] === '' || d.wcSnapshot[k] === undefined ? 'Not entered' : esc(d.wcSnapshot[k])}</b>
                </div>
              `).join('')}
              <div class="resultRow total"><span>Indicative additional facility (LKR)</span><b>${money(d.wcSnapshot?.requested)}</b></div>
              <p>Planning estimate only. Subject to verified audited figures, complete cash flow, repayment capacity and bank assessment.</p>
            </section>
            <section class="docSection">
              <h2>Attachment register</h2>
              ${d.sections.flatMap(sec => (sec.files || []).map(f => `<p>${esc(f.name)} · ${esc(sec.name)} · ${Math.round((f.size || 0) / 1024)} KB</p>`)).join('')}
              <p>Non-image evidence is indexed above and remains downloadable from the workspace; it is not embedded as a separate file in the PDF. Provide these supporting files separately to the bank.</p>
            </section>
          </div>
        </div>
      ` : ''}
    `;
  }

  function renderAuditPage() {
    const s = appState.s;
    return `
      <div class="pageTitle">
        <div>
          <h1>Activity log</h1>
          <p>Recent workspace changes (latest 300 entries).</p>
        </div>
      </div>
      <div class="card">
        ${s.audit.map(a => `
          <div class="simpleRow">
            <span><b>${esc(a.action)}</b><small>${esc(a.by)}${a.details ? ' · ' + esc(a.details) : ''}</small></span>
            <small>${esc(new Date(a.date).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' }))}</small>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderSettingsPage() {
    const s = appState.s;
    return `
      <div class="pageTitle">
        <div>
          <h1>Setup &amp; backup</h1>
          <p>Configure proposal metadata, optional AI endpoint, and full workspace backups.</p>
        </div>
      </div>
      <div class="split">
        <div class="card">
          <h2>Proposal settings</h2>
          <label class="field"><span>Company</span><input id="cfg-company" value="${esc(s.company)}"></label>
          <label class="field"><span>Proposal title</span><input id="cfg-title" value="${esc(s.title)}"></label>
          <label class="field"><span>Financial period</span><input id="cfg-period" value="${esc(s.period)}"></label>
          <label class="field"><span>Bank / branch</span><input id="cfg-bank" value="${esc(s.bank)}"></label>
          <button class="btn primary" id="cfg-save">Save settings</button>
        </div>
        <div class="card">
          <h2>AI integration</h2>
          <p>Optional approved server endpoint. No API secret is stored in this app.</p>
          <label class="field">
            <span>AI refinement endpoint</span>
            <input id="cfg-endpoint" value="${esc(s.endpoint)}" placeholder="https://your-server/api/refine">
            <small>IT-provided HTTPS endpoint; same-origin recommended. Server must authenticate and enforce authorization.</small>
          </label>
          <p class="muted">POST JSON <code>{instruction, sections:[{id,name,text}]}</code>; expected JSON <code>{sections:[{id,text}]}</code>. Endpoint must keep keys server-side, restrict access, validate inputs and secure confidential data.</p>
          <button class="btn primary" id="cfg-ep-save">Save endpoint</button>
        </div>
      </div>
      <div class="card">
        <h2>Workspace backup</h2>
        <p>Export data, account details and attachments as a JSON backup. Keep it encrypted or in a secure restricted location.</p>
        <div class="actions">
          <button class="btn primary" id="bk-export">Export full backup</button>
          <label class="btn upload">Import backup<input id="bk-import" type="file" accept=".json"></label>
        </div>
      </div>
      <div class="card">
        <h2>IT deployment checklist</h2>
        <div class="alert info">This multi-user workspace connects directly to Supabase (<code>sps_</code> tables and <code>sps-attachments</code> storage) without Realtime. For production hardening:</div>
        <ul class="checklistText">
          <li>Serve over HTTPS (e.g., GitHub Pages or internal HTTPS host).</li>
          <li>Upgrade <code>sps_users</code> demo passwords to hashed credentials or Supabase Auth when ready for external exposure.</li>
          <li>Restrict Supabase RLS policies if moving beyond an internal trusted team workspace.</li>
          <li>Run AI calls through a protected server-side endpoint; never embed a Gemini/OpenAI API key in client JS.</li>
          <li>Validate loan model with Finance and obtain the selected bank’s current requirements.</li>
        </ul>
      </div>
    `;
  }

  // ---- Main Render & Event Wiring ----
  function render() {
    const root = document.getElementById('app');
    const s = appState.s;
    if (!s) {
      root.innerHTML = `<div class="loading">${esc(appState.err || 'Opening Proposal Studio…')}</div>`;
      return;
    }
    const me = getMe();
    if (!me) {
      renderLogin();
      return;
    }

    const admin = me.role === 'admin';
    const myTasks = s.tasks.filter(t => admin || t.assignee === appState.meId);
    const pending = s.tasks.filter(t => t.required && (!done(t) || !t.assignee));
    const total = s.tasks.filter(t => t.required).length;
    const complete = total - pending.length;
    const pct = total ? Math.round(complete / total * 100) : 0;
    const nav = getNav(me);
    if (!nav.some(x => x[0] === appState.page)) appState.page = 'dashboard';
    const title = nav.find(x => x[0] === appState.page)?.[1] || 'Overview';

    let pageHtml = '';
    if (appState.page === 'dashboard') pageHtml = renderDashboard(me, admin, myTasks, pending, total, complete, pct);
    else if (appState.page === 'tasks') pageHtml = renderTasksPage(title, admin, myTasks);
    else if (appState.page === 'outline' && admin) pageHtml = renderOutlinePage();
    else if (appState.page === 'users' && admin) pageHtml = renderUsersPage();
    else if (appState.page === 'materials') pageHtml = renderMaterialsPage(admin || ['Production', 'Sales Coordination', 'Sales Management'].includes(me.dept));
    else if (appState.page === 'cash') pageHtml = renderWCPage(admin || me.dept === 'Finance');
    else if (appState.page === 'draft' && admin) pageHtml = renderDraftPage(pending);
    else if (appState.page === 'audit' && admin) pageHtml = renderAuditPage();
    else if (appState.page === 'settings' && admin) pageHtml = renderSettingsPage();

    root.innerHTML = `
      <div class="shell">
        <div class="sidebarBackdrop ${appState.mobile ? 'open' : ''}" id="sidebar-backdrop"></div>
        <aside class="sidebar ${appState.mobile ? 'open' : ''}">
          <div class="brand">
            <span class="brandMark">S</span>
            <div>Softcreation<small>PROPOSAL STUDIO</small></div>
          </div>
          <div class="sideLabel">WORKSPACE</div>
          <div class="navList">
            ${nav.map(([p, name]) => `
              <button class="nav ${appState.page === p ? 'active' : ''}" data-nav="${esc(p)}">
                <span class="navIcon">${iconChar(p)}</span>
                ${esc(name)}
                ${p === 'tasks' ? `<span class="navCount">${myTasks.filter(t => !done(t)).length}</span>` : ''}
              </button>
            `).join('')}
          </div>
          <div class="sideBottom">
            <div class="localStatus"><span></span> Supabase synced</div>
            <div class="profile">
              <div class="avatar">${esc(me.name.slice(0, 2).toUpperCase())}</div>
              <div>
                <b>${esc(me.name)}</b>
                <small>${admin ? 'Administrator' : esc(me.dept)}</small>
              </div>
              <button class="iconBtn" id="signout-btn" title="Sign out" aria-label="Sign out">↪</button>
            </div>
          </div>
        </aside>
        <main>
          <header class="topbar">
            <button class="menuBtn iconBtn" id="menu-btn" aria-label="Toggle menu">☰</button>
            <div><span class="crumb">Working Capital / </span><b>${esc(title)}</b></div>
            <div class="topRight">
              <span class="pill">FY ${esc(s.period)}</span>
              <span class="muted desktop">${esc(s.company)}</span>
            </div>
          </header>
          <nav class="mobileNavStrip" id="mobile-nav-strip" aria-label="Quick navigation">
            ${nav.map(([p, name]) => `
              <button class="mNavChip ${appState.page === p ? 'active' : ''}" data-nav="${esc(p)}">
                <span>${iconChar(p)}</span>
                <span>${esc(name)}</span>
                ${p === 'tasks' ? `<span class="mBadge">${myTasks.filter(t => !done(t)).length}</span>` : ''}
              </button>
            `).join('')}
          </nav>
          <div class="content">
            ${appState.err ? `<div class="alert warn">${esc(appState.err)}</div>` : ''}
            ${pageHtml}
          </div>
        </main>
      </div>
    `;

    // Shell events
    root.querySelectorAll('[data-nav]').forEach(btn => {
      btn.onclick = () => go(btn.getAttribute('data-nav'));
    });
    const activeChip = root.querySelector('#mobile-nav-strip .mNavChip.active');
    if (activeChip) {
      activeChip.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
    document.getElementById('menu-btn').onclick = () => {
      appState.mobile = !appState.mobile;
      render();
    };
    document.getElementById('sidebar-backdrop').onclick = () => {
      appState.mobile = false;
      render();
    };
    document.getElementById('signout-btn').onclick = () => {
      localStorage.removeItem(SESSION_KEY);
      appState.meId = '';
      appState.page = 'dashboard';
      closeModal();
      render();
    };

    // Task open triggers
    root.querySelectorAll('[data-open-task]').forEach(btn => {
      btn.onclick = () => {
        const t = s.tasks.find(x => x.id === btn.getAttribute('data-open-task'));
        if (t) openTaskModal(t, false);
      };
    });

    // Dashboard events
    if (appState.page === 'dashboard') {
      const mBtn = document.getElementById('dash-manage');
      if (mBtn) mBtn.onclick = () => go('outline');
      const gBtn = document.getElementById('dash-gen');
      if (gBtn) gBtn.onclick = generateDraft;
      const vtBtn = document.getElementById('dash-view-tasks');
      if (vtBtn) vtBtn.onclick = () => go('tasks');
      const aoBtn = document.getElementById('dash-all-out');
      if (aoBtn) aoBtn.onclick = () => go('tasks');
      const mtBtn = document.getElementById('dash-my-tasks');
      if (mtBtn) mtBtn.onclick = () => go('tasks');
    }

    // Tasks page events
    if (appState.page === 'tasks') {
      const newBtn = document.getElementById('tasks-new');
      if (newBtn) {
        newBtn.onclick = () => openTaskModal({
          id: uid(),
          sectionId: s.sections[0]?.id || '',
          title: '',
          dept: 'Finance',
          assignee: '',
          instruction: '',
          required: true,
          status: 'pending',
          text: '',
          attachments: [],
          due: '',
          review: '',
          sort_order: s.tasks.length + 1,
          updated: ''
        }, true);
      }

      const updateTaskTable = () => {
        const f = appState.filter;
        const filtered = myTasks.filter(t =>
          (f.dept === 'All' || t.dept === f.dept) &&
          (f.status === 'All' || t.status === f.status) &&
          `${t.title} ${t.dept} ${s.users.find(u => u.id === t.assignee)?.name || ''}`.toLowerCase().includes(f.q.toLowerCase())
        );
        const tbody = document.getElementById('tasks-tbody');
        tbody.innerHTML = filtered.map(t => {
          const secName = s.sections.find(a => a.id === t.sectionId)?.name || 'No section';
          const owner = s.users.find(u => u.id === t.assignee)?.name;
          return `
            <tr>
              <td><b>${esc(t.title)}</b><small>${esc(secName)} · ${t.required ? 'Required' : 'Optional'}</small></td>
              <td>${esc(t.dept)}</td>
              <td>${owner ? esc(owner) : `<span class="warnText">Unassigned</span>`}</td>
              <td>${esc(t.due || '—')}</td>
              <td>${badgeHtml(t.status)}</td>
              <td><button class="btn ghost" data-open-task="${esc(t.id)}">Open →</button></td>
            </tr>
          `;
        }).join('');
        tbody.querySelectorAll('[data-open-task]').forEach(btn => {
          btn.onclick = () => {
            const t = s.tasks.find(x => x.id === btn.getAttribute('data-open-task'));
            if (t) openTaskModal(t, false);
          };
        });
      };

      document.getElementById('f-q').oninput = e => { appState.filter.q = e.target.value; updateTaskTable(); };
      const fDept = document.getElementById('f-dept');
      if (fDept) fDept.onchange = e => { appState.filter.dept = e.target.value; updateTaskTable(); };
      document.getElementById('f-status').onchange = e => { appState.filter.status = e.target.value; updateTaskTable(); };
    }

    // Outline page events
    if (appState.page === 'outline') {
      document.getElementById('out-export').onclick = outlineDownload;
      document.getElementById('out-new').onclick = () => openSectionModal({ id: uid(), name: '', dept: 'Management' }, true);
      root.querySelectorAll('[data-edit-sec]').forEach(btn => {
        btn.onclick = () => {
          const sec = s.sections.find(x => x.id === btn.getAttribute('data-edit-sec'));
          if (sec) openSectionModal(sec, false);
        };
      });
      root.querySelectorAll('[data-add-sub]').forEach(btn => {
        btn.onclick = () => {
          const sec = s.sections.find(x => x.id === btn.getAttribute('data-add-sub'));
          if (!sec) return;
          openTaskModal({
            id: uid(),
            sectionId: sec.id,
            title: '',
            dept: sec.dept,
            assignee: '',
            instruction: '',
            required: true,
            status: 'pending',
            text: '',
            attachments: [],
            due: '',
            review: '',
            sort_order: s.tasks.length + 1,
            updated: ''
          }, true);
        };
      });
    }

    // Users page events
    if (appState.page === 'users') {
      document.getElementById('usr-new').onclick = () => openUserModal({
        id: uid(), name: '', username: '', password: '', dept: 'Unassigned', role: 'staff', active: true
      }, true);
      document.getElementById('dept-new').onclick = openDepartmentModal;
      root.querySelectorAll('[data-edit-usr]').forEach(btn => {
        btn.onclick = () => {
          const u = s.users.find(x => x.id === btn.getAttribute('data-edit-usr'));
          if (u) openUserModal(u, false);
        };
      });
      root.querySelectorAll('[data-reset-pw]').forEach(btn => {
        btn.onclick = () => {
          const u = s.users.find(x => x.id === btn.getAttribute('data-reset-pw'));
          if (u) openResetPasswordModal(u);
        };
      });
      root.querySelectorAll('[data-toggle-usr]').forEach(btn => {
        btn.onclick = async () => {
          const u = s.users.find(x => x.id === btn.getAttribute('data-toggle-usr'));
          if (!u) return;
          if (u.id === appState.meId) return notice('Your own administrator account must remain active.');
          const nextActive = !u.active;
          try {
            await DB.patchUser(u.id, { active: nextActive });
            u.active = nextActive;
            await logAction((nextActive ? 'Activated user: ' : 'Deactivated user: ') + u.name);
            render();
            notice(u.name + (nextActive ? ' activated' : ' deactivated'));
          } catch (ex) {
            notice('Update failed: ' + ex.message);
          }
        };
      });
    }

    // Materials page events
    if (appState.page === 'materials') {
      document.getElementById('mat-export').onclick = () => {
        const rows = s.materials.map(x => ({ ...x, ...calcMaterial(x) }));
        const heads = ['SKU', 'Material', 'Width mm', 'Height mm', 'UPS', 'Source web mm', 'Roll length m', 'Monthly rolls', 'Waste %', 'Material m2', 'Cost LKR'];
        const vals = rows.map(r => [r.sku, r.material, s.materials.find(x => x.id === r.id).width, r.height, r.ups, r.width, r.length, r.rolls, r.waste, r.total.toFixed(3), r.cost.toFixed(2)]);
        download('Softcreation_Material_Requirements.csv', [heads, ...vals].map(a => a.map(x => '"' + String(x ?? '').replaceAll('"', '""') + '"').join(',')).join('\n'), 'text/csv');
      };

      const tplBtn = document.getElementById('mat-template');
      if (tplBtn) {
        tplBtn.onclick = () => download('Material_Import_Template.csv', 'sku,material,width,height,ups,gapX,gapY,edge,web,length,labels,rolls,waste,rate\nEXAMPLE-55X55-TT,Thermal Transfer,55,55,1,3,2.75,0,60,60,,100,5,146\n', 'text/csv');
      }

      const addBtn = document.getElementById('mat-add');
      if (addBtn) addBtn.onclick = () => openMaterialModal(blankMaterial());

      const impInput = document.getElementById('mat-import');
      if (impInput) {
        impInput.onchange = async e => {
          const f = e.target.files[0];
          e.target.value = '';
          if (!f) return;
          try {
            const str = (await f.text()).replace(/^\uFEFF/, '');
            const data = [];
            let row = [], val = '', quoted = false;
            for (let i = 0; i < str.length; i++) {
              const ch = str[i];
              if (ch === '"') {
                if (quoted && str[i + 1] === '"') { val += '"'; i++; }
                else quoted = !quoted;
              } else if (ch === ',' && !quoted) {
                row.push(val); val = '';
              } else if (ch === '\n' && !quoted) {
                row.push(val.replace(/\r$/, '')); data.push(row); row = []; val = '';
              } else {
                val += ch;
              }
            }
            if (val || row.length) { row.push(val.replace(/\r$/, '')); data.push(row); }
            if (quoted) throw new Error('Unclosed quoted field');
            const headers = data.shift().map(v => v.trim());
            const required = ['sku', 'material', 'width', 'height', 'ups', 'rolls'];
            if (!required.every(v => headers.includes(v))) throw new Error('Use the CSV template column headings');
            const list = [];
            for (const [i, r] of data.entries()) {
              if (r.every(x => !x.trim())) continue;
              const v = Object.fromEntries(headers.map((h, j) => [h, (r[j] || '').trim()]));
              const m = { ...blankMaterial(), ...v, id: uid() };
              if (!m.sku || !matTypes.includes(m.material) || !num(m.width) || !num(m.height) || !num(m.ups) || !num(m.rolls) || (!num(m.length) && !num(m.labels))) {
                throw new Error('Line ' + (i + 2) + ': invalid SKU, material, dimensions, UPS, quantity or length');
              }
              for (const k of matFields.map(x => x[1])) {
                if (m[k] !== '' && (!Number.isFinite(Number(m[k])) || num(m[k]) < 0)) throw new Error('Line ' + (i + 2) + ': invalid ' + k);
              }
              if (['ups', 'rolls', 'labels'].some(k => m[k] !== '' && !Number.isInteger(num(m[k])))) {
                throw new Error('Line ' + (i + 2) + ': UPS, rolls and labels must be whole numbers');
              }
              if (calcMaterial(m).width < num(m.width) * num(m.ups) + Math.max(0, num(m.ups) - 1) * num(m.gapX)) {
                throw new Error('Line ' + (i + 2) + ': source width is too narrow');
              }
              list.push(m);
            }
            if (!list.length) throw new Error('No data rows');
            if (confirm('Import ' + list.length + ' SKU variants as new rows? Remove sample rows and avoid duplicates.')) {
              await DB.insertMaterials(list);
              s.materials = [...s.materials, ...list];
              await markStale();
              await logAction('Updated material planner', `Imported ${list.length} SKU variants`);
              render();
              notice(list.length + ' SKU variants imported');
            }
          } catch (ex) {
            notice('Import failed: ' + ex.message);
          }
        };
      }

      const bindMatEdit = () => {
        root.querySelectorAll('[data-edit-mat]').forEach(btn => {
          btn.onclick = () => {
            const m = s.materials.find(x => x.id === btn.getAttribute('data-edit-mat'));
            if (m) openMaterialModal(m);
          };
        });
      };
      bindMatEdit();

      document.getElementById('mat-q').oninput = e => {
        appState.matQuery = e.target.value;
        const rows = s.materials.map(x => ({ ...x, ...calcMaterial(x) }));
        const filtered = rows.filter(r => (r.sku + ' ' + r.material).toLowerCase().includes(appState.matQuery.toLowerCase()));
        const tbody = document.getElementById('mat-tbody');
        const canEdit = admin || ['Production', 'Sales Coordination', 'Sales Management'].includes(me.dept);
        tbody.innerHTML = filtered.map(r => {
          const orig = s.materials.find(x => x.id === r.id);
          return `
            <tr>
              <td><b>${esc(r.sku)}</b><small>${esc(r.material)}</small></td>
              <td>${esc(orig.width)} × ${esc(r.height)}</td>
              <td>${esc(r.ups)}</td>
              <td>${esc(r.width)} mm / ${r.length.toFixed(2)} m</td>
              <td>${esc(r.rolls)}</td>
              <td>${r.total.toFixed(2)}</td>
              <td>${money(r.cost)}</td>
              <td>${canEdit ? `<button class="btn ghost" data-edit-mat="${esc(r.id)}">Edit</button>` : ''}</td>
            </tr>
          `;
        }).join('');
        bindMatEdit();
      };
    }

    // Working Capital page events
    if (appState.page === 'cash') {
      const saveBtn = document.getElementById('wc-save');
      const refreshWC = () => {
        const w = appState.wcLocal;
        const c = calcWC(w);
        document.getElementById('wc-req').textContent = 'LKR ' + money(c.requested);
        document.getElementById('wc-ar').textContent = money(c.ar);
        document.getElementById('wc-inv').textContent = money(c.inv);
        document.getElementById('wc-ap').textContent = `(${money(c.ap)})`;
        document.getElementById('wc-buf').textContent = money(c.buffer);
        document.getElementById('wc-cont').textContent = money(w.contingency);
        document.getElementById('wc-need').textContent = money(c.need);
        document.getElementById('wc-avail').textContent = `(${money(w.available)})`;
        document.getElementById('wc-int').textContent = money(c.interest);
        [7, 30, 40, 60, 90].forEach(d => {
          const el = root.querySelector(`[data-dso="${d}"]`);
          if (el) el.textContent = 'LKR ' + money(calcWC({ ...w, dso: d }).requested);
        });
        const isSaved = JSON.stringify(w) === JSON.stringify(s.wc);
        saveBtn.disabled = isSaved;
        saveBtn.textContent = isSaved ? 'Saved assumptions' : 'Save assumptions';
      };

      root.querySelectorAll('[data-wc]').forEach(inp => {
        inp.oninput = () => {
          const k = inp.getAttribute('data-wc');
          const v = inp.value;
          appState.wcLocal[k] = v === '' ? '' : Math.max(0, k === 'creditPct' ? Math.min(100, num(v)) : num(v));
          refreshWC();
        };
      });

      saveBtn.onclick = async () => {
        try {
          await DB.saveSettings({ wc_assumptions: appState.wcLocal });
          s.wc = { ...appState.wcLocal };
          await markStale();
          await logAction('Updated working capital assumptions');
          refreshWC();
          notice('Assumptions saved');
        } catch (ex) {
          notice('Save failed: ' + ex.message);
        }
      };
    }

    // Draft page events
    if (appState.page === 'draft') {
      document.getElementById('dr-gen').onclick = () => {
        if (!s.draft || confirm('Regenerate from submissions? This replaces manual draft edits.')) generateDraft();
      };

      if (s.draft) {
        const printBtn = document.getElementById('dr-print');
        if (printBtn) {
          printBtn.onclick = () => {
            appState.draftView = 'preview';
            render();
            setTimeout(async () => {
              const imgs = [...document.querySelectorAll('.paper img')];
              await Promise.race([
                Promise.all(imgs.map(img => img.decode().catch(() => {}))),
                new Promise(r => setTimeout(r, 2500))
              ]);
              window.print();
            }, 700);
          };
        }

        document.getElementById('tab-edit').onclick = () => { appState.draftView = 'edit'; render(); };
        document.getElementById('tab-prev').onclick = () => { appState.draftView = 'preview'; render(); };

        const buildPrompt = () => {
          const d = s.draft;
          return `You are preparing a bank working capital proposal for ${s.company}. Rewrite the submitted evidence into clear professional English. Maintain every numerical value, label unverified assumptions, never invent accounts, figures, collateral, credit terms or commitments. Separate audit loss from working capital shortage. Flag contradictions and gaps. Do not claim bank approval. Retain attachment references. Return the refined proposal in the same section order.\n\n` +
            d.sections.map(x => x.name + '\n' + x.text + '\nEvidence: ' + (x.files || []).map(f => f.name).join(', ')).join('\n\n');
        };

        document.getElementById('dr-prompt').onclick = () => download('Softcreation_AI_Refinement_Prompt.txt', buildPrompt());

        const aiBtn = document.getElementById('dr-ai');
        aiBtn.onclick = async () => {
          if (!s.endpoint) return notice('Configure an approved AI server endpoint in Setup.');
          if (!confirm('Send the current proposal text (not attachments) to the configured AI endpoint? Only continue if approved for confidential business data.')) return;
          aiBtn.disabled = true;
          aiBtn.textContent = 'Refining…';
          try {
            const d = s.draft;
            const r = await fetch(s.endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                instruction: buildPrompt(),
                sections: d.sections.map(x => ({ id: x.id, name: x.name, text: x.text }))
              })
            });
            if (!r.ok) throw new Error('Server returned ' + r.status);
            const result = await r.json();
            if (!Array.isArray(result.sections)) throw new Error('Expected JSON: {sections:[{id,text}]}');
            const map = new Map(result.sections.map(x => [x.id, x.text]));
            if (!d.sections.every(x => typeof map.get(x.id) === 'string')) throw new Error('AI response is missing sections.');
            d.sections = d.sections.map(x => ({ ...x, text: map.get(x.id) }));
            d.aiReviewed = false;
            await DB.saveDraft(d);
            render();
            notice('AI refinement received. Verify against original evidence.');
          } catch (ex) {
            notice('AI request failed: ' + ex.message);
            aiBtn.disabled = false;
            aiBtn.textContent = 'Refine with AI';
          }
        };

        // Editor bindings & debounced save to Supabase
        if (appState.draftView === 'edit') {
          let saveTimer = null;
          const scheduleDraftSave = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => DB.saveDraft(s.draft).catch(() => {}), 500);
          };
          document.getElementById('dr-title').oninput = e => {
            s.draft.title = e.target.value;
            const pt = document.getElementById('paper-title');
            if (pt) pt.textContent = s.draft.title;
            scheduleDraftSave();
          };
          document.getElementById('dr-bank').oninput = e => {
            s.draft.bank = e.target.value;
            const pb = document.getElementById('paper-bank');
            if (pb) pb.textContent = 'Prepared for ' + (s.draft.bank || '[Bank / branch to be confirmed]');
            scheduleDraftSave();
          };
          root.querySelectorAll('[data-dr-sec]').forEach(ta => {
            ta.oninput = () => {
              const id = ta.getAttribute('data-dr-sec');
              s.draft.sections = s.draft.sections.map(a => a.id === id ? { ...a, text: ta.value } : a);
              const ps = root.querySelector(`[data-paper-sec="${id}"]`);
              if (ps) ps.textContent = ta.value || 'No narrative submitted; consult supporting evidence.';
              scheduleDraftSave();
            };
          });
          const editorEl = document.getElementById('dr-editor');
          if (editorEl) {
            const allFiles = s.draft.sections.flatMap(sec => sec.files || []);
            bindAttachmentButtons(editorEl, allFiles, null);
          }
        }
        hydrateImages(document.getElementById('dr-paper'));
      }
    }

    // Settings page events
    if (appState.page === 'settings') {
      document.getElementById('cfg-save').onclick = async () => {
        const patch = {
          company: document.getElementById('cfg-company').value,
          title: document.getElementById('cfg-title').value,
          period: document.getElementById('cfg-period').value,
          bank: document.getElementById('cfg-bank').value
        };
        try {
          await DB.saveSettings(patch);
          Object.assign(s, patch);
          await markStale();
          await logAction('Updated proposal settings');
          render();
          notice('Settings saved');
        } catch (ex) {
          notice('Save failed: ' + ex.message);
        }
      };

      document.getElementById('cfg-ep-save').onclick = async () => {
        const ep = document.getElementById('cfg-endpoint').value.trim();
        if (ep && !/^https:\/\//i.test(ep) && !ep.startsWith('/')) {
          return notice('Use HTTPS or a same-origin /api path.');
        }
        try {
          await DB.saveSettings({ ai_endpoint: ep });
          s.endpoint = ep;
          await logAction('Updated approved AI endpoint');
          notice('Endpoint saved');
        } catch (ex) {
          notice('Save failed: ' + ex.message);
        }
      };

      const expBtn = document.getElementById('bk-export');
      expBtn.onclick = async () => {
        expBtn.disabled = true;
        expBtn.textContent = 'Working…';
        try {
          const payload = await DB.exportFullBackup(s);
          download('ProposalStudio_Backup_' + today() + '.json', JSON.stringify(payload), 'application/json');
          notice('Backup downloaded. Store securely.');
        } catch (ex) {
          notice('Backup failed: ' + ex.message);
        } finally {
          expBtn.disabled = false;
          expBtn.textContent = 'Export full backup';
        }
      };

      document.getElementById('bk-import').onchange = async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          const b = JSON.parse(await file.text());
          if (b.format !== 'ProposalStudio-v1' || !Array.isArray(b.state?.tasks) || !Array.isArray(b.state?.users) || !Array.isArray(b.state?.sections) || !Array.isArray(b.files) || !b.state.users.some(u => u.role === 'admin' && u.active)) {
            throw new Error('Invalid workspace backup');
          }
          if (!confirm('Replace the entire current workspace with this backup? Export your existing workspace first.')) return;
          notice('Restoring backup…');
          await DB.restoreFullBackup(b);
          appState.s = await DB.loadWorkspace();
          appState.wcLocal = { ...appState.s.wc };
          await logAction('Restored workspace backup');
          render();
          notice('Workspace restored; sign in again if needed.');
        } catch (ex) {
          notice('Restore failed: ' + ex.message);
        }
      };
    }
  }

  // Boot
  async function boot() {
    try {
      const savedUid = localStorage.getItem(SESSION_KEY);
      if (savedUid) {
        const u = await DB.fetchUserById(savedUid);
        if (u) {
          appState.meId = u.id;
          appState.s = await DB.loadWorkspace();
          appState.wcLocal = { ...appState.s.wc };
        } else {
          localStorage.removeItem(SESSION_KEY);
          appState.s = { users: [] };
        }
      } else {
        appState.s = { users: [] };
      }
    } catch (ex) {
      appState.err = 'Could not connect to Supabase: ' + ex.message;
      appState.s = { users: [] };
    }
    render();
  }

  // 5-second background polling (no Realtime, paused when tab is hidden)
  let pollBusy = false;
  async function pollWorkspace() {
    if (document.hidden || !appState.meId || pollBusy) return;
    const modalOpen = document.getElementById('modal-root')?.innerHTML.trim() !== '';
    if (modalOpen) return;
    const activeEl = document.activeElement;
    const editingField = activeEl && document.getElementById('app')?.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
    if (editingField) return;

    pollBusy = true;
    try {
      const fresh = await DB.loadWorkspace();
      const meStillActive = fresh.users.find(u => u.id === appState.meId && u.active);
      if (!meStillActive) {
        localStorage.removeItem(SESSION_KEY);
        appState.meId = '';
        appState.s = { users: [] };
        render();
        return;
      }
      const wcDirty = appState.s && appState.wcLocal && JSON.stringify(appState.wcLocal) !== JSON.stringify(appState.s.wc);
      appState.s = fresh;
      if (!wcDirty) appState.wcLocal = { ...fresh.wc };
      render();
    } catch (_) {
      // Silent retry on next 5s tick
    } finally {
      pollBusy = false;
    }
  }

  setInterval(pollWorkspace, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollWorkspace();
  });

  boot();
})();
