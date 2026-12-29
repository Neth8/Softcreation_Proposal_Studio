/* Softcreation Proposal Studio — Supabase Data & Storage Layer (No Realtime) */
(function () {
  const SUPABASE_URL = 'https://qyxgamverzdmhtvezbft.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_4XEww63kZBPmcxBUbjA6rA_ZqA720UA';

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });

  const BUCKET = 'sps-attachments';
  const urlCache = new Map();

  function b64(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
  }

  function fromDataURL(s) {
    const [m, b] = s.split(',');
    const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0));
    return new Blob([bytes], { type: m.split(':')[1].split(';')[0] });
  }

  function sanitizeFileName(name) {
    return String(name || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_');
  }

  async function signIn(username, password) {
    const uname = String(username || '').trim();
    const { data, error } = await sb
      .from('sps_users')
      .select('id, username, password, full_name, role, department_id, active')
      .ilike('username', uname)
      .eq('active', true)
      .limit(1);
    if (error) throw new Error(error.message);
    const u = data && data[0];
    if (!u || u.password !== password) return null;
    return u;
  }

  async function fetchUserById(id) {
    if (!id) return null;
    const { data, error } = await sb
      .from('sps_users')
      .select('id, username, full_name, role, department_id, active')
      .eq('id', id)
      .eq('active', true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data || null;
  }

  async function loadWorkspace() {
    const [
      deptsRes,
      usersRes,
      secsRes,
      tasksRes,
      attsRes,
      matsRes,
      setRes,
      draftRes,
      auditRes
    ] = await Promise.all([
      sb.from('sps_departments').select('id, name, sort_order').order('sort_order', { ascending: true }).order('name', { ascending: true }),
      sb.from('sps_users').select('id, username, password, full_name, role, department_id, active, created_at').order('created_at', { ascending: true }),
      sb.from('sps_sections').select('id, code, title, department_id, sort_order, created_at').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      sb.from('sps_tasks').select('id, section_id, department_id, title, instructions, assignee_id, due_date, status, content, review_comment, required, sort_order, updated_at').order('sort_order', { ascending: true }).order('title', { ascending: true }),
      sb.from('sps_attachments').select('id, task_id, file_name, mime_type, size_bytes, storage_path, uploaded_by, created_at').order('created_at', { ascending: true }),
      sb.from('sps_materials').select('id, sku_name, material_type, width, height, ups, gap_x, gap_y, edge, web, length, labels_per_roll, rolls, waste_pct, rate_lkr, updated_at').order('updated_at', { ascending: true }),
      sb.from('sps_settings').select('id, company, title, period, bank, wc_assumptions, ai_endpoint, updated_at').eq('id', 1).maybeSingle(),
      sb.from('sps_drafts').select('id, title, company, bank_branch, period, sections, material_snapshot, wc_snapshot, stale, generated_at, updated_at').eq('id', 1).maybeSingle(),
      sb.from('sps_audit').select('id, actor_username, action, details, created_at').order('created_at', { ascending: false }).limit(300)
    ]);

    for (const r of [deptsRes, usersRes, secsRes, tasksRes, attsRes, matsRes, setRes, draftRes, auditRes]) {
      if (r.error) throw new Error(r.error.message);
    }

    const deptRows = deptsRes.data || [];
    const deptById = new Map(deptRows.map(d => [d.id, d.name]));

    const users = (usersRes.data || []).map(u => ({
      id: u.id,
      name: u.full_name,
      username: u.username,
      password: u.password,
      department_id: u.department_id,
      dept: u.department_id ? (deptById.get(u.department_id) || 'Unassigned') : 'Unassigned',
      role: u.role,
      active: u.active
    }));

    const sections = (secsRes.data || []).map(sec => ({
      id: sec.id,
      code: sec.code,
      name: sec.title,
      department_id: sec.department_id,
      dept: sec.department_id ? (deptById.get(sec.department_id) || 'Management') : 'Management',
      sort_order: sec.sort_order
    }));

    const attByTask = new Map();
    for (const a of (attsRes.data || [])) {
      const item = {
        id: a.id,
        task_id: a.task_id,
        name: a.file_name,
        type: a.mime_type,
        size: Number(a.size_bytes || 0),
        storage_path: a.storage_path,
        uploaded_by: a.uploaded_by
      };
      if (!attByTask.has(a.task_id)) attByTask.set(a.task_id, []);
      attByTask.get(a.task_id).push(item);
    }

    const tasks = (tasksRes.data || []).map(t => ({
      id: t.id,
      sectionId: t.section_id,
      department_id: t.department_id,
      dept: t.department_id ? (deptById.get(t.department_id) || 'Finance') : 'Finance',
      title: t.title,
      instruction: t.instructions,
      assignee: t.assignee_id || '',
      due: t.due_date || '',
      status: t.status,
      text: t.content || '',
      review: t.review_comment || '',
      required: !!t.required,
      sort_order: t.sort_order || 0,
      updated: t.updated_at || '',
      attachments: attByTask.get(t.id) || []
    }));

    const materials = (matsRes.data || []).map(m => ({
      id: m.id,
      sku: m.sku_name,
      material: m.material_type,
      width: m.width ?? '',
      height: m.height ?? '',
      ups: m.ups ?? 1,
      gapX: m.gap_x ?? 3,
      gapY: m.gap_y ?? 2.75,
      edge: m.edge ?? 0,
      web: m.web ?? '',
      length: m.length ?? '',
      labels: m.labels_per_roll ?? '',
      rolls: m.rolls ?? '',
      waste: m.waste_pct ?? 5,
      rate: m.rate_lkr ?? ''
    }));

    const cfg = setRes.data || {
      company: 'Softcreation (Pvt) Ltd',
      title: 'Working Capital Financing Proposal',
      period: '2025–26',
      bank: '',
      wc_assumptions: { sales: '', creditPct: 100, dso: 60, cost: '', dio: '', purchases: '', dpo: '', expense: '', buffer: 2, available: '', contingency: '', rate: '', months: '' },
      ai_endpoint: ''
    };

    const dr = draftRes.data;
    const draft = dr ? {
      title: dr.title,
      company: dr.company,
      bank: dr.bank_branch,
      period: dr.period,
      sections: dr.sections || [],
      materialSnapshot: dr.material_snapshot || [],
      wcSnapshot: dr.wc_snapshot || {},
      stale: !!dr.stale,
      created: dr.generated_at || dr.updated_at
    } : null;

    const audit = (auditRes.data || []).map(a => ({
      id: a.id,
      date: a.created_at,
      by: a.actor_username,
      action: a.action,
      details: a.details
    }));

    return {
      version: 1,
      company: cfg.company,
      title: cfg.title,
      period: cfg.period,
      bank: cfg.bank,
      endpoint: cfg.ai_endpoint || '',
      wc: cfg.wc_assumptions || {},
      deptRows,
      departments: deptRows.map(d => d.name),
      users,
      sections,
      tasks,
      materials,
      draft,
      audit
    };
  }

  function deptIdFor(deptRows, deptName) {
    if (!deptName || deptName === 'Unassigned') return null;
    const found = deptRows.find(d => d.name === deptName);
    return found ? found.id : null;
  }

  async function addAudit(actorUsername, action, details = '') {
    const { data, error } = await sb
      .from('sps_audit')
      .insert({ actor_username: actorUsername || 'System', action, details })
      .select('id, actor_username, action, details, created_at')
      .single();
    if (error) throw new Error(error.message);
    return { id: data.id, date: data.created_at, by: data.actor_username, action: data.action, details: data.details };
  }

  async function markDraftStale() {
    const { error } = await sb.from('sps_drafts').update({ stale: true, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) throw new Error(error.message);
  }

  async function saveTask(t, deptRows, isNew) {
    const payload = {
      id: t.id,
      section_id: t.sectionId,
      department_id: deptIdFor(deptRows, t.dept),
      title: t.title,
      instructions: t.instruction || '',
      assignee_id: t.assignee || null,
      due_date: t.due || '',
      status: t.status,
      content: t.text || '',
      review_comment: t.review || '',
      required: !!t.required,
      sort_order: t.sort_order || 0,
      updated_at: new Date().toISOString()
    };
    const q = isNew
      ? sb.from('sps_tasks').insert(payload)
      : sb.from('sps_tasks').update(payload).eq('id', t.id);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }

  async function deleteTask(t) {
    const paths = (t.attachments || []).map(a => a.storage_path).filter(Boolean);
    if (paths.length) {
      const { error: stErr } = await sb.storage.from(BUCKET).remove(paths);
      if (stErr) throw new Error(stErr.message);
      for (const a of t.attachments) {
        if (urlCache.has(a.id)) {
          URL.revokeObjectURL(urlCache.get(a.id));
          urlCache.delete(a.id);
        }
      }
    }
    const { error } = await sb.from('sps_tasks').delete().eq('id', t.id);
    if (error) throw new Error(error.message);
  }

  async function uploadAttachment(taskId, file, uploadedBy) {
    const id = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
    const storagePath = `${taskId}/${id}_${sanitizeFileName(file.name)}`;
    const { error: upErr } = await sb.storage.from(BUCKET).upload(storagePath, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false
    });
    if (upErr) throw new Error(upErr.message);

    const row = {
      id,
      task_id: taskId,
      file_name: file.name,
      mime_type: file.type || '',
      size_bytes: file.size || 0,
      storage_path: storagePath,
      uploaded_by: uploadedBy || ''
    };
    const { error: dbErr } = await sb.from('sps_attachments').insert(row);
    if (dbErr) {
      await sb.storage.from(BUCKET).remove([storagePath]).catch(() => {});
      throw new Error(dbErr.message);
    }
    return {
      id,
      task_id: taskId,
      name: row.file_name,
      type: row.mime_type,
      size: row.size_bytes,
      storage_path: storagePath,
      uploaded_by: row.uploaded_by
    };
  }

  async function deleteAttachment(att) {
    if (att.storage_path) {
      const { error: stErr } = await sb.storage.from(BUCKET).remove([att.storage_path]);
      if (stErr) throw new Error(stErr.message);
    }
    if (urlCache.has(att.id)) {
      URL.revokeObjectURL(urlCache.get(att.id));
      urlCache.delete(att.id);
    }
    const { error } = await sb.from('sps_attachments').delete().eq('id', att.id);
    if (error) throw new Error(error.message);
  }

  async function downloadAttachmentBlob(att) {
    const { data, error } = await sb.storage.from(BUCKET).download(att.storage_path);
    if (error) throw new Error(error.message);
    return data;
  }

  async function getAttachmentObjectUrl(att) {
    if (urlCache.has(att.id)) return urlCache.get(att.id);
    const blob = await downloadAttachmentBlob(att);
    const url = URL.createObjectURL(blob);
    urlCache.set(att.id, url);
    return url;
  }

  async function saveSection(sec, deptRows, isNew) {
    const payload = {
      id: sec.id,
      code: sec.code || '',
      title: sec.name,
      department_id: deptIdFor(deptRows, sec.dept),
      sort_order: sec.sort_order ?? 0
    };
    const q = isNew
      ? sb.from('sps_sections').insert(payload)
      : sb.from('sps_sections').update(payload).eq('id', sec.id);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }

  async function deleteSection(id) {
    const { error } = await sb.from('sps_sections').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  async function addDepartment(name, sortOrder) {
    const { data, error } = await sb
      .from('sps_departments')
      .insert({ name, sort_order: sortOrder })
      .select('id, name, sort_order')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  async function saveUser(u, deptRows, isNew) {
    const payload = {
      id: u.id,
      username: u.username.trim(),
      full_name: u.name.trim(),
      role: u.role,
      department_id: deptIdFor(deptRows, u.dept),
      active: !!u.active
    };
    if (isNew || u.password) {
      payload.password = u.password;
    }
    const q = isNew
      ? sb.from('sps_users').insert(payload)
      : sb.from('sps_users').update(payload).eq('id', u.id);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }

  async function patchUser(id, patch) {
    const { error } = await sb.from('sps_users').update(patch).eq('id', id);
    if (error) throw new Error(error.message);
  }

  function toMaterialRow(m) {
    const numOrNull = v => (v === '' || v === null || v === undefined ? null : Number(v));
    const intOrNull = v => (v === '' || v === null || v === undefined ? null : parseInt(v, 10));
    return {
      id: m.id,
      sku_name: m.sku,
      material_type: m.material,
      width: Number(m.width),
      height: Number(m.height),
      ups: parseInt(m.ups, 10) || 1,
      gap_x: Number(m.gapX || 0),
      gap_y: Number(m.gapY || 0),
      edge: Number(m.edge || 0),
      web: numOrNull(m.web),
      length: numOrNull(m.length),
      labels_per_roll: intOrNull(m.labels),
      rolls: parseInt(m.rolls, 10) || 0,
      waste_pct: Number(m.waste || 0),
      rate_lkr: numOrNull(m.rate),
      updated_at: new Date().toISOString()
    };
  }

  async function saveMaterial(m, isNew) {
    const payload = toMaterialRow(m);
    const q = isNew
      ? sb.from('sps_materials').insert(payload)
      : sb.from('sps_materials').update(payload).eq('id', m.id);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }

  async function insertMaterials(list) {
    if (!list.length) return;
    const { error } = await sb.from('sps_materials').insert(list.map(toMaterialRow));
    if (error) throw new Error(error.message);
  }

  async function deleteMaterial(id) {
    const { error } = await sb.from('sps_materials').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  async function saveSettings(patch) {
    const payload = { ...patch, updated_at: new Date().toISOString() };
    const { error } = await sb.from('sps_settings').update(payload).eq('id', 1);
    if (error) throw new Error(error.message);
  }

  async function saveDraft(d) {
    const payload = {
      id: 1,
      title: d.title,
      company: d.company,
      bank_branch: d.bank || '',
      period: d.period || '',
      sections: d.sections || [],
      material_snapshot: d.materialSnapshot || [],
      wc_snapshot: d.wcSnapshot || {},
      stale: !!d.stale,
      generated_at: d.created || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const { error } = await sb.from('sps_drafts').upsert(payload, { onConflict: 'id' });
    if (error) throw new Error(error.message);
  }

  async function exportFullBackup(state) {
    const fileMap = new Map();
    for (const t of state.tasks) {
      for (const f of t.attachments || []) fileMap.set(f.id, f);
    }
    if (state.draft?.sections) {
      for (const sec of state.draft.sections) {
        for (const f of sec.files || []) {
          if (!fileMap.has(f.id) && f.storage_path) fileMap.set(f.id, f);
        }
      }
    }
    const files = [];
    for (const f of fileMap.values()) {
      const blob = await downloadAttachmentBlob(f);
      files.push({ ...f, data: await b64(blob) });
    }
    return {
      format: 'ProposalStudio-v1',
      state,
      files
    };
  }

  async function restoreFullBackup(b) {
    const st = b.state;
    // Decode all files first so invalid data fails before mutating DB
    const decodedFiles = (b.files || []).map(f => ({ ...f, blob: fromDataURL(f.data) }));

    // Clear existing storage objects in sps-attachments
    const { data: folders } = await sb.storage.from(BUCKET).list('', { limit: 1000 });
    if (folders && folders.length) {
      const toRemove = [];
      for (const item of folders) {
        if (item.id === null) {
          const { data: sub } = await sb.storage.from(BUCKET).list(item.name, { limit: 1000 });
          for (const sf of sub || []) toRemove.push(`${item.name}/${sf.name}`);
        } else {
          toRemove.push(item.name);
        }
      }
      if (toRemove.length) await sb.storage.from(BUCKET).remove(toRemove);
    }
    for (const u of urlCache.values()) URL.revokeObjectURL(u);
    urlCache.clear();

    // Clear tables in FK-safe order
    const tables = ['sps_audit', 'sps_attachments', 'sps_tasks', 'sps_sections', 'sps_users', 'sps_departments', 'sps_materials', 'sps_drafts'];
    for (const tbl of tables) {
      const { error } = await sb.from(tbl).delete().neq('id', tbl === 'sps_drafts' ? -1 : '00000000-0000-0000-0000-000000000000');
      if (error) throw new Error(`Clear ${tbl}: ${error.message}`);
    }

    // Re-insert departments
    const deptNames = st.departments || [];
    const deptRows = deptNames.map((name, idx) => ({
      id: st.deptRows?.find(d => d.name === name)?.id || crypto.randomUUID(),
      name,
      sort_order: idx + 1
    }));
    if (deptRows.length) {
      const { error } = await sb.from('sps_departments').insert(deptRows);
      if (error) throw new Error(error.message);
    }
    const dId = name => deptIdFor(deptRows, name);

    // Re-insert users
    if (st.users?.length) {
      const { error } = await sb.from('sps_users').insert(st.users.map(u => ({
        id: u.id,
        username: u.username,
        password: u.password || 'demo123',
        full_name: u.name,
        role: u.role,
        department_id: dId(u.dept),
        active: u.active !== false
      })));
      if (error) throw new Error(error.message);
    }

    // Re-insert sections
    if (st.sections?.length) {
      const { error } = await sb.from('sps_sections').insert(st.sections.map((sec, idx) => ({
        id: sec.id,
        code: sec.code || String(idx + 1).padStart(2, '0'),
        title: sec.name,
        department_id: dId(sec.dept),
        sort_order: sec.sort_order ?? idx + 1
      })));
      if (error) throw new Error(error.message);
    }

    // Re-insert tasks
    if (st.tasks?.length) {
      const { error } = await sb.from('sps_tasks').insert(st.tasks.map((t, idx) => ({
        id: t.id,
        section_id: t.sectionId,
        department_id: dId(t.dept),
        title: t.title,
        instructions: t.instruction || '',
        assignee_id: t.assignee || null,
        due_date: t.due || '',
        status: t.status || 'pending',
        content: t.text || '',
        review_comment: t.review || '',
        required: t.required !== false,
        sort_order: t.sort_order ?? idx + 1,
        updated_at: t.updated || new Date().toISOString()
      })));
      if (error) throw new Error(error.message);
    }

    // Upload files & insert attachment metadata
    const fileBlobMap = new Map(decodedFiles.map(f => [f.id, f]));
    const attRows = [];
    for (const t of st.tasks || []) {
      for (const a of t.attachments || []) {
        const f = fileBlobMap.get(a.id);
        if (!f) continue;
        const storagePath = a.storage_path || `${t.id}/${a.id}_${sanitizeFileName(a.name)}`;
        const { error: upErr } = await sb.storage.from(BUCKET).upload(storagePath, f.blob, {
          contentType: a.type || f.blob.type || 'application/octet-stream',
          upsert: true
        });
        if (upErr) throw new Error(upErr.message);
        attRows.push({
          id: a.id,
          task_id: t.id,
          file_name: a.name,
          mime_type: a.type || '',
          size_bytes: a.size || f.blob.size || 0,
          storage_path: storagePath,
          uploaded_by: a.uploaded_by || ''
        });
      }
    }
    if (attRows.length) {
      const { error } = await sb.from('sps_attachments').insert(attRows);
      if (error) throw new Error(error.message);
    }

    // Re-insert materials
    if (st.materials?.length) {
      await insertMaterials(st.materials);
    }

    // Update settings
    await saveSettings({
      company: st.company || 'Softcreation (Pvt) Ltd',
      title: st.title || 'Working Capital Financing Proposal',
      period: st.period || '2025–26',
      bank: st.bank || '',
      wc_assumptions: st.wc || {},
      ai_endpoint: st.endpoint || ''
    });

    // Re-insert draft if present
    if (st.draft) {
      await saveDraft({ ...st.draft, period: st.period || st.draft.period || '' });
    }

    // Re-insert audit
    if (st.audit?.length) {
      const { error } = await sb.from('sps_audit').insert(st.audit.slice(-300).map(a => ({
        actor_username: a.by || 'System',
        action: a.action,
        details: a.details || '',
        created_at: a.date || new Date().toISOString()
      })));
      if (error) throw new Error(error.message);
    }
  }

  window.SPS_DB = {
    signIn,
    fetchUserById,
    loadWorkspace,
    addAudit,
    markDraftStale,
    saveTask,
    deleteTask,
    uploadAttachment,
    deleteAttachment,
    downloadAttachmentBlob,
    getAttachmentObjectUrl,
    saveSection,
    deleteSection,
    addDepartment,
    saveUser,
    patchUser,
    saveMaterial,
    insertMaterials,
    deleteMaterial,
    saveSettings,
    saveDraft,
    exportFullBackup,
    restoreFullBackup
  };
})();
