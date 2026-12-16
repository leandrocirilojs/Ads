/*
 * app.js — app de estudos (painel, disciplinas, trabalhos, Pomodoro,
 * flashcards, anotações e média). Sem backend: tudo em localStorage.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ads-estudos-ra.v1';

  // Disciplinas modelo de ADS: editáveis/excluíveis. Nenhum prazo ou nota
  // inventado — trabalhos, sessões e notas começam vazios.
  var STARTER_SUBJECTS = [
    { name: 'Projeto de Software', color: '#0f766e' },
    { name: 'Programação', color: '#2563eb' },
    { name: 'Banco de Dados', color: '#7c3aed' },
    { name: 'Estrutura de Dados', color: '#d97706' },
    { name: 'Engenharia de Software', color: '#db2777' }
  ];

  var STATUS_LABEL = { a_fazer: 'A fazer', fazendo: 'Fazendo', revisao: 'Em revisão', entregue: 'Entregue' };
  var PRIORITY_LABEL = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function daysUntil(iso) {
    if (!iso) return null;
    var a = new Date(todayISO() + 'T12:00:00');
    var b = new Date(iso + 'T12:00:00');
    return Math.round((b - a) / 86400000);
  }
  function fmtDate(iso) {
    if (!iso) return 'sem prazo';
    var p = iso.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }
  function dueTag(task) {
    if (task.status === 'entregue') return '<span class="tag done">Entregue</span>';
    var d = daysUntil(task.due);
    if (d === null) return '<span class="tag">Sem prazo</span>';
    if (d < 0) return '<span class="tag overdue">Atrasado há ' + (-d) + ' dia(s)</span>';
    if (d === 0) return '<span class="tag soon">Vence hoje</span>';
    if (d === 1) return '<span class="tag soon">Vence amanhã</span>';
    if (d <= 7) return '<span class="tag soon">Vence em ' + d + ' dias</span>';
    return '<span class="tag">Vence em ' + d + ' dias</span>';
  }

  /* ---------------- estado ---------------- */
  function defaultState() {
    return {
      subjects: STARTER_SUBJECTS.map(function (s) {
        return { id: uid(), name: s.name, teacher: '', color: s.color };
      }),
      tasks: [], sessions: [], flashcards: [], notes: [], grades: []
    };
  }
  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      var parsed = JSON.parse(raw);
      ['subjects', 'tasks', 'sessions', 'flashcards', 'notes', 'grades'].forEach(function (k) {
        if (!Array.isArray(parsed[k])) parsed[k] = [];
      });
      return parsed;
    } catch (e) { return defaultState(); }
  }
  var state = loadState();
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { alert('Não consegui salvar neste navegador (armazenamento cheio ou bloqueado).'); }
  }
  save(); // garante as disciplinas modelo na primeira visita

  function subjectById(id) { return state.subjects.find(function (s) { return s.id === id; }) || null; }
  function subjectLabel(id) {
    var s = subjectById(id);
    return s ? '<span class="dot" style="background:' + esc(s.color) + '"></span>' + esc(s.name) : 'Sem disciplina';
  }

  /* ---------------- abas ---------------- */
  function showTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === name); });
    document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    if (name === 'sala' && window.Room3D) window.Room3D.onShow();
  }
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () { showTab(t.dataset.tab); });
  });
  document.querySelectorAll('[data-go]').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.go); });
  });
  // Link com código de sala (?sala=ABC123) abre direto na Sala RA.
  var params = new URLSearchParams(location.search);
  if (params.get('sala')) {
    showTab('sala');
    document.addEventListener('DOMContentLoaded', function () {
      var input = $('roomCode');
      if (input) input.value = params.get('sala').toUpperCase();
    });
  }

  /* ---------------- selects de disciplina ---------------- */
  var SUBJECT_SELECTS = ['taskSubject', 'pomoSubject', 'sessionSubject', 'cardSubject', 'noteSubject', 'gradeSubject', 'needSubject'];
  function fillSubjectSelects() {
    SUBJECT_SELECTS.forEach(function (id) {
      var sel = $(id); if (!sel) return;
      var current = sel.value;
      sel.innerHTML = '<option value="">Sem disciplina</option>' + state.subjects.map(function (s) {
        return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
      }).join('');
      if (current) sel.value = current;
      // Nota/média precisam de disciplina para aparecer na lista: pré-seleciona a primeira.
      if ((id === 'gradeSubject' || id === 'needSubject') && !sel.value && state.subjects.length) {
        sel.value = state.subjects[0].id;
      }
    });
    var filter = $('cardFilter');
    var cur = filter.value;
    filter.innerHTML = '<option value="">Todas as disciplinas</option>' + state.subjects.map(function (s) {
      return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
    }).join('');
    filter.value = cur;
  }

  /* ---------------- disciplinas ---------------- */
  function renderSubjects() {
    $('subjectList').innerHTML = state.subjects.length ? state.subjects.map(function (s) {
      return '<div class="item"><div class="item-head"><span class="item-title">' +
        '<span class="dot" style="background:' + esc(s.color) + '"></span>' + esc(s.name) + '</span>' +
        '<span class="meta">' + (s.teacher ? 'Prof. ' + esc(s.teacher) : '') + '</span></div>' +
        '<div class="actions"><button class="btn small" data-edit-subject="' + s.id + '">Editar</button>' +
        '<button class="btn small ghost" data-del-subject="' + s.id + '">Excluir</button></div></div>';
    }).join('') : '<p class="empty">Nenhuma disciplina. Adicione a primeira acima.</p>';
  }
  $('subjectForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('subjectId').value;
    var data = { name: $('subjectName').value.trim(), teacher: $('subjectTeacher').value.trim(), color: $('subjectColor').value };
    if (!data.name) return;
    if (id) Object.assign(subjectById(id), data);
    else state.subjects.push(Object.assign({ id: uid() }, data));
    resetSubjectForm(); save(); renderAll();
  });
  function resetSubjectForm() {
    $('subjectForm').reset(); $('subjectId').value = ''; $('subjectColor').value = '#0f766e';
    $('subjectCancel').classList.add('hidden');
  }
  $('subjectCancel').addEventListener('click', resetSubjectForm);
  $('subjectList').addEventListener('click', function (e) {
    var edit = e.target.closest('[data-edit-subject]');
    var del = e.target.closest('[data-del-subject]');
    if (edit) {
      var s = subjectById(edit.dataset.editSubject);
      $('subjectId').value = s.id; $('subjectName').value = s.name;
      $('subjectTeacher').value = s.teacher || ''; $('subjectColor').value = s.color;
      $('subjectCancel').classList.remove('hidden');
      $('subjectName').focus();
    }
    if (del && confirm('Excluir esta disciplina? Trabalhos e anotações dela são mantidos, só ficam sem disciplina.')) {
      state.subjects = state.subjects.filter(function (x) { return x.id !== del.dataset.delSubject; });
      save(); renderAll();
    }
  });

  /* ---------------- trabalhos ---------------- */
  function taskProgress(task) {
    if (!task.checklist.length) return null;
    var done = task.checklist.filter(function (c) { return c.done; }).length;
    return { done: done, total: task.checklist.length, pct: Math.round(done / task.checklist.length * 100) };
  }
  function taskHTML(task, compact) {
    var prog = taskProgress(task);
    var html = '<div class="item"><div class="item-head"><span class="item-title">' + esc(task.title) + '</span>' + dueTag(task) + '</div>' +
      '<div class="meta">' + subjectLabel(task.subjectId) + ' · Prazo: ' + fmtDate(task.due) +
      ' · <span class="tag ' + task.priority + '">' + PRIORITY_LABEL[task.priority] + '</span> · ' + STATUS_LABEL[task.status] + '</div>';
    if (!compact && task.desc) html += '<p>' + esc(task.desc) + '</p>';
    if (prog) html += '<div class="meta">Checklist: ' + prog.done + '/' + prog.total + '</div><progress value="' + prog.pct + '" max="100"></progress>';
    if (!compact && task.checklist.length) {
      html += '<ul class="checklist">' + task.checklist.map(function (c, i) {
        return '<li class="' + (c.done ? 'done' : '') + '"><label><input type="checkbox" data-check="' + task.id + ':' + i + '"' +
          (c.done ? ' checked' : '') + '><span>' + esc(c.text) + '</span></label></li>';
      }).join('') + '</ul>';
    }
    if (!compact) {
      html += '<div class="actions">' +
        (task.status !== 'entregue' ? '<button class="btn small primary" data-done-task="' + task.id + '">Marcar entregue</button>' : '') +
        '<button class="btn small" data-edit-task="' + task.id + '">Editar</button>' +
        '<button class="btn small ghost" data-del-task="' + task.id + '">Excluir</button></div>';
    }
    return html + '</div>';
  }
  function sortedTasks(list) {
    return list.slice().sort(function (a, b) {
      if ((a.status === 'entregue') !== (b.status === 'entregue')) return a.status === 'entregue' ? 1 : -1;
      return String(a.due || '9999-12-31').localeCompare(String(b.due || '9999-12-31'));
    });
  }
  function renderTasks() {
    var q = $('taskSearch').value.trim().toLowerCase();
    var filter = $('taskFilter').value;
    var list = sortedTasks(state.tasks).filter(function (t) {
      if (filter === 'pendentes' && t.status === 'entregue') return false;
      if (filter !== 'todos' && filter !== 'pendentes' && t.status !== filter) return false;
      return !q || t.title.toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q);
    });
    $('taskList').innerHTML = list.length ? list.map(function (t) { return taskHTML(t, false); }).join('')
      : '<p class="empty">Nenhum trabalho aqui. Cadastre o próximo trabalho ao lado.</p>';
  }
  $('taskSearch').addEventListener('input', renderTasks);
  $('taskFilter').addEventListener('change', renderTasks);
  $('taskForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('taskId').value;
    var checklist = $('taskChecklist').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var existing = id ? state.tasks.find(function (t) { return t.id === id; }) : null;
    var data = {
      title: $('taskTitle').value.trim(),
      subjectId: $('taskSubject').value || null,
      due: $('taskDue').value || null,
      priority: $('taskPriority').value,
      status: $('taskStatus').value,
      desc: $('taskDesc').value.trim(),
      // Ao editar, preserva o "feito" das etapas que continuam com o mesmo texto.
      checklist: checklist.map(function (text) {
        var old = existing && existing.checklist.find(function (c) { return c.text === text; });
        return { text: text, done: old ? old.done : false };
      })
    };
    if (!data.title) return;
    if (existing) Object.assign(existing, data);
    else state.tasks.push(Object.assign({ id: uid() }, data));
    resetTaskForm(); save(); renderAll();
  });
  function resetTaskForm() {
    $('taskForm').reset(); $('taskId').value = '';
    $('taskFormTitle').textContent = 'Novo trabalho';
    $('taskCancel').classList.add('hidden');
  }
  $('taskCancel').addEventListener('click', resetTaskForm);
  $('taskList').addEventListener('click', function (e) {
    var done = e.target.closest('[data-done-task]');
    var edit = e.target.closest('[data-edit-task]');
    var del = e.target.closest('[data-del-task]');
    if (done) {
      state.tasks.find(function (t) { return t.id === done.dataset.doneTask; }).status = 'entregue';
      save(); renderAll();
    }
    if (edit) {
      var t = state.tasks.find(function (x) { return x.id === edit.dataset.editTask; });
      $('taskId').value = t.id; $('taskTitle').value = t.title;
      $('taskSubject').value = t.subjectId || ''; $('taskDue').value = t.due || '';
      $('taskPriority').value = t.priority; $('taskStatus').value = t.status;
      $('taskDesc').value = t.desc || '';
      $('taskChecklist').value = t.checklist.map(function (c) { return c.text; }).join('\n');
      $('taskFormTitle').textContent = 'Editar trabalho';
      $('taskCancel').classList.remove('hidden');
      $('taskTitle').focus();
    }
    if (del && confirm('Excluir este trabalho?')) {
      state.tasks = state.tasks.filter(function (x) { return x.id !== del.dataset.delTask; });
      save(); renderAll();
    }
  });
  $('taskList').addEventListener('change', function (e) {
    var box = e.target.closest('[data-check]');
    if (!box) return;
    var parts = box.dataset.check.split(':');
    var task = state.tasks.find(function (t) { return t.id === parts[0]; });
    if (task && task.checklist[Number(parts[1])]) {
      task.checklist[Number(parts[1])].done = box.checked;
      save(); renderAll();
    }
  });

  /* ---------------- painel ---------------- */
  function renderDashboard() {
    var pending = state.tasks.filter(function (t) { return t.status !== 'entregue'; });
    $('statPending').textContent = pending.length;
    $('statOverdue').textContent = pending.filter(function (t) { var d = daysUntil(t.due); return d !== null && d < 0; }).length;
    $('statWeek').textContent = pending.filter(function (t) { var d = daysUntil(t.due); return d !== null && d >= 0 && d <= 7; }).length;
    var weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 6);
    var minutes = state.sessions.filter(function (s) { return new Date(s.date + 'T12:00:00') >= weekAgo; })
      .reduce(function (sum, s) { return sum + s.minutes; }, 0);
    $('statStudy').textContent = minutes >= 60 ? Math.floor(minutes / 60) + 'h' + String(minutes % 60).padStart(2, '0') : minutes + ' min';
    var upcoming = sortedTasks(pending).slice(0, 6);
    $('upcomingList').innerHTML = upcoming.length ? upcoming.map(function (t) { return taskHTML(t, true); }).join('')
      : '<p class="empty">Nenhum prazo pendente. Cadastre um trabalho na aba Trabalhos.</p>';
  }

  /* ---------------- estudos / Pomodoro ---------------- */
  $('sessionDate').value = todayISO();
  function addSession(subjectId, topic, minutes, date) {
    state.sessions.unshift({ id: uid(), subjectId: subjectId || null, topic: topic || '', minutes: minutes, date: date || todayISO() });
    save(); renderAll();
  }
  function renderSessions() {
    $('sessionList').innerHTML = state.sessions.length ? state.sessions.slice(0, 12).map(function (s) {
      return '<div class="item"><div class="item-head"><span class="item-title">' + esc(s.topic || 'Sessão de estudo') + '</span>' +
        '<span class="tag">' + s.minutes + ' min</span></div>' +
        '<div class="meta">' + subjectLabel(s.subjectId) + ' · ' + fmtDate(s.date) + '</div>' +
        '<div class="actions"><button class="btn small ghost" data-del-session="' + s.id + '">Excluir</button></div></div>';
    }).join('') : '<p class="empty">Nenhuma sessão registrada ainda.</p>';
  }
  $('sessionForm').addEventListener('submit', function (e) {
    e.preventDefault();
    addSession($('sessionSubject').value, $('sessionTopic').value.trim(),
      Math.max(1, Number($('sessionMinutes').value) || 0), $('sessionDate').value);
    $('sessionTopic').value = '';
  });
  $('sessionList').addEventListener('click', function (e) {
    var del = e.target.closest('[data-del-session]');
    if (del) { state.sessions = state.sessions.filter(function (s) { return s.id !== del.dataset.delSession; }); save(); renderAll(); }
  });

  var pomo = { total: 25 * 60, left: 25 * 60, timer: null, running: false };
  function drawTimer() {
    $('timerDisplay').textContent = String(Math.floor(pomo.left / 60)).padStart(2, '0') + ':' + String(pomo.left % 60).padStart(2, '0');
  }
  function stopPomo() { clearInterval(pomo.timer); pomo.timer = null; pomo.running = false; $('pomoStart').textContent = 'Começar'; }
  document.querySelectorAll('[data-minutes]').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('[data-minutes]').forEach(function (x) { x.classList.toggle('active', x === b); });
      stopPomo();
      pomo.total = pomo.left = Number(b.dataset.minutes) * 60;
      drawTimer();
    });
  });
  $('pomoStart').addEventListener('click', function () {
    if (pomo.running) return;
    if (pomo.left <= 0) pomo.left = pomo.total;
    pomo.running = true;
    $('pomoStart').textContent = 'Estudando...';
    $('pomoHint').textContent = 'Foco! Ao terminar, a sessão é registrada automaticamente.';
    pomo.timer = setInterval(function () {
      pomo.left--;
      drawTimer();
      if (pomo.left <= 0) {
        stopPomo();
        var minutes = Math.round(pomo.total / 60);
        addSession($('pomoSubject').value, $('pomoTopic').value.trim() || 'Pomodoro', minutes, todayISO());
        $('pomoHint').textContent = 'Tempo! Sessão de ' + minutes + ' min registrada. Descanse um pouco.';
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        pomo.left = pomo.total; drawTimer();
      }
    }, 1000);
  });
  $('pomoPause').addEventListener('click', function () { stopPomo(); $('pomoStart').textContent = 'Continuar'; });
  $('pomoReset').addEventListener('click', function () { stopPomo(); pomo.left = pomo.total; drawTimer(); });
  drawTimer();

  /* ---------------- flashcards ---------------- */
  var flipped = {};
  function renderFlashcards() {
    var filter = $('cardFilter').value;
    var list = state.flashcards.filter(function (c) { return !filter || c.subjectId === filter; });
    $('flashcardList').innerHTML = list.length ? list.map(function (c) {
      var open = !!flipped[c.id];
      return '<div class="flash" data-flip="' + c.id + '">' +
        '<div class="meta">' + subjectLabel(c.subjectId) + ' · ' + (c.known ? '<span class="tag done">Já sei</span>' : '<span class="tag media">Revisar</span>') + '</div>' +
        '<div class="q">' + esc(c.question) + '</div>' +
        (open ? '<div class="a">' + esc(c.answer) + '</div>' : '<div class="meta">Toque para ver a resposta</div>') +
        '<div class="actions"><button class="btn small primary" data-know="' + c.id + '">Já sei</button>' +
        '<button class="btn small" data-review="' + c.id + '">Preciso revisar</button>' +
        '<button class="btn small ghost" data-del-card="' + c.id + '">Excluir</button></div></div>';
    }).join('') : '<p class="empty">Nenhum flashcard. Crie o primeiro ao lado.</p>';
  }
  $('cardFilter').addEventListener('change', renderFlashcards);
  $('cardForm').addEventListener('submit', function (e) {
    e.preventDefault();
    state.flashcards.unshift({
      id: uid(), subjectId: $('cardSubject').value || null,
      question: $('cardQuestion').value.trim(), answer: $('cardAnswer').value.trim(), known: false
    });
    e.target.reset(); save(); renderAll();
  });
  $('flashcardList').addEventListener('click', function (e) {
    var know = e.target.closest('[data-know]');
    var review = e.target.closest('[data-review]');
    var del = e.target.closest('[data-del-card]');
    var flip = e.target.closest('[data-flip]');
    if (know) { state.flashcards.find(function (c) { return c.id === know.dataset.know; }).known = true; save(); renderAll(); return; }
    if (review) { state.flashcards.find(function (c) { return c.id === review.dataset.review; }).known = false; save(); renderAll(); return; }
    if (del) { state.flashcards = state.flashcards.filter(function (c) { return c.id !== del.dataset.delCard; }); save(); renderAll(); return; }
    if (flip) { flipped[flip.dataset.flip] = !flipped[flip.dataset.flip]; renderFlashcards(); }
  });

  /* ---------------- anotações ---------------- */
  function renderNotes() {
    var q = $('noteSearch').value.trim().toLowerCase();
    var list = state.notes.slice().sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); })
      .filter(function (n) { return !q || (n.title + ' ' + n.content).toLowerCase().includes(q); });
    $('noteList').innerHTML = list.length ? list.map(function (n) {
      return '<div class="item"><div class="item-head"><span class="item-title">' + (n.pinned ? '📌 ' : '') + esc(n.title) + '</span>' +
        '<span class="tag">' + (n.kind === 'codigo' ? esc(n.lang || 'código') : 'anotação') + '</span></div>' +
        '<div class="meta">' + subjectLabel(n.subjectId) + '</div>' +
        (n.kind === 'codigo' ? '<pre class="note-code">' + esc(n.content) + '</pre>' : '<p class="note-text">' + esc(n.content) + '</p>') +
        '<div class="actions"><button class="btn small" data-copy-note="' + n.id + '">Copiar</button>' +
        '<button class="btn small" data-pin-note="' + n.id + '">' + (n.pinned ? 'Desafixar' : 'Fixar') + '</button>' +
        '<button class="btn small ghost" data-del-note="' + n.id + '">Excluir</button></div></div>';
    }).join('') : '<p class="empty">Nenhuma anotação encontrada.</p>';
  }
  $('noteSearch').addEventListener('input', renderNotes);
  $('noteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    state.notes.unshift({
      id: uid(), title: $('noteTitle').value.trim(), subjectId: $('noteSubject').value || null,
      kind: $('noteKind').value, lang: $('noteLang').value.trim(), content: $('noteContent').value, pinned: false
    });
    e.target.reset(); save(); renderAll();
  });
  $('noteList').addEventListener('click', function (e) {
    var copy = e.target.closest('[data-copy-note]');
    var pin = e.target.closest('[data-pin-note]');
    var del = e.target.closest('[data-del-note]');
    if (copy) {
      var note = state.notes.find(function (n) { return n.id === copy.dataset.copyNote; });
      if (navigator.clipboard) navigator.clipboard.writeText(note.content).then(function () { copy.textContent = 'Copiado!'; });
    }
    if (pin) {
      var n2 = state.notes.find(function (n) { return n.id === pin.dataset.pinNote; });
      n2.pinned = !n2.pinned; save(); renderAll();
    }
    if (del && confirm('Excluir esta anotação?')) {
      state.notes = state.notes.filter(function (n) { return n.id !== del.dataset.delNote; });
      save(); renderAll();
    }
  });

  /* ---------------- média ---------------- */
  function subjectAverage(subjectId) {
    var grades = state.grades.filter(function (g) { return g.subjectId === subjectId; });
    var weight = grades.reduce(function (s, g) { return s + g.weight; }, 0);
    if (!weight) return null;
    return {
      grades: grades, weight: weight,
      average: grades.reduce(function (s, g) { return s + g.value * g.weight; }, 0) / weight
    };
  }
  function renderGrades() {
    var blocks = state.subjects.map(function (s) {
      var info = subjectAverage(s.id);
      if (!info) return '';
      return '<div class="item"><div class="item-head"><span class="item-title">' +
        '<span class="dot" style="background:' + esc(s.color) + '"></span>' + esc(s.name) + '</span>' +
        '<span class="average">' + info.average.toFixed(2).replace('.', ',') + '</span></div>' +
        info.grades.map(function (g) {
          return '<div class="item-head"><span>' + esc(g.name) + ' — <b>' + String(g.value).replace('.', ',') + '</b> (peso ' + g.weight + ')</span>' +
            '<button class="btn small ghost" data-del-grade="' + g.id + '">Excluir</button></div>';
        }).join('') + '</div>';
    }).filter(Boolean);
    $('gradeList').innerHTML = blocks.length ? blocks.join('') : '<p class="empty">Nenhuma nota registrada ainda.</p>';
  }
  $('gradeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    state.grades.push({
      id: uid(), subjectId: $('gradeSubject').value || null, name: $('gradeName').value.trim(),
      value: Math.min(10, Math.max(0, Number($('gradeValue').value) || 0)),
      weight: Math.max(0.1, Number($('gradeWeight').value) || 1)
    });
    $('gradeName').value = ''; $('gradeValue').value = '';
    save(); renderAll();
  });
  $('gradeList').addEventListener('click', function (e) {
    var del = e.target.closest('[data-del-grade]');
    if (del) { state.grades = state.grades.filter(function (g) { return g.id !== del.dataset.delGrade; }); save(); renderAll(); }
  });
  $('needForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var subjectId = $('needSubject').value || null;
    var target = Number($('needTarget').value) || 0;
    var remaining = Math.max(0.1, Number($('needWeight').value) || 1);
    var info = subjectAverage(subjectId);
    var currentPoints = info ? info.average * info.weight : 0;
    var currentWeight = info ? info.weight : 0;
    var needed = (target * (currentWeight + remaining) - currentPoints) / remaining;
    var out = $('needResult');
    if (needed <= 0) out.textContent = 'Você já garantiu a média ' + target + ' mesmo tirando 0 no que falta.';
    else if (needed > 10) out.textContent = 'Precisaria de ' + needed.toFixed(2).replace('.', ',') + ' — acima de 10, não dá para alcançar essa média só com o peso restante.';
    else out.textContent = 'Você precisa tirar ' + needed.toFixed(2).replace('.', ',') + ' no peso que falta para fechar com média ' + String(target).replace('.', ',') + '.';
  });

  /* ---------------- render geral ---------------- */
  function renderAll() {
    fillSubjectSelects();
    renderSubjects();
    renderTasks();
    renderDashboard();
    renderSessions();
    renderFlashcards();
    renderNotes();
    renderGrades();
  }
  renderAll();
})();
