// Shared browser code for the QueueFlow pages. Plain JavaScript, no build step (ADR-007).
// Layer: browser UI. Shows data from the API; all rules are enforced on the server.

const POLL_INTERVAL_MS = 3000; // ADR-008: polling instead of SSE for the prototype

// Every request goes through here so the CSRF header is never forgotten (ADR-005).
async function callApi(method, path, body) {
  const headers = { 'X-Requested-With': 'QueueFlow' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  if (response.status !== 204) {
    data = await response.json().catch(() => null);
  }
  return { status: response.status, data };
}

function show(elementId, visible) {
  document.getElementById(elementId).hidden = !visible;
}

function setText(elementId, text) {
  document.getElementById(elementId).textContent = text;
}

function pageForRole(role) {
  const pages = { STUDENT: '/student.html', EMPLOYEE: '/employee.html', MANAGER: '/manager.html' };
  return pages[role];
}

async function signOut() {
  await callApi('POST', '/api/auth/logout');
  window.location.href = '/login.html';
}

// ---------- Login page ----------

function initLoginPage() {
  document.getElementById('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    setText('login-message', '');
    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;

    const result = await callApi('POST', '/api/auth/login', { username, password });
    if (result.status === 200) {
      window.location.href = pageForRole(result.data.user.role);
    } else if (result.status === 401) {
      setText('login-message', 'Wrong username or password.');
    } else {
      setText('login-message', 'Sign in failed. Please try again.');
    }
  });
}

// ---------- Student page ----------

function describeTicket(ticket) {
  if (ticket.status === 'WAITING') {
    const ahead = ticket.peopleAhead;
    return {
      status: 'Waiting',
      detail: ahead === 0 ? 'You are next.' : `${ahead} ${ahead === 1 ? 'person' : 'people'} ahead of you.`,
    };
  }
  if (ticket.status === 'CALLED') {
    return { status: "It's your turn!", detail: `Please go to ${ticket.counterName} now.` };
  }
  return { status: 'Being served', detail: `You are being served at ${ticket.counterName}.` };
}

function showTicket(ticket) {
  show('no-ticket', false);
  show('ticket-card', true);
  const text = describeTicket(ticket);
  setText('ticket-number', `#${ticket.ticketNumber}`);
  setText('ticket-status', text.status);
  setText('ticket-detail', text.detail);
  document.getElementById('ticket-card').dataset.status = ticket.status;
  document.getElementById('ticket-card').dataset.ticketId = ticket.id;
  show('cancel-button', ticket.status === 'WAITING');
}

function showNoTicket() {
  show('ticket-card', false);
  show('no-ticket', true);
}

function markFresh(isFresh) {
  show('stale-label', !isFresh);
  if (isFresh) {
    setText('last-updated', `Updated ${new Date().toLocaleTimeString()}`);
  }
}

async function refreshMyTicket() {
  try {
    const result = await callApi('GET', '/api/tickets/me');
    if (result.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    if (result.status === 200) {
      showTicket(result.data.ticket);
    } else if (result.status === 404) {
      showNoTicket();
    } else {
      markFresh(false);
      return;
    }
    markFresh(true);
  } catch {
    markFresh(false); // network error: keep the last data on screen, marked as stale
  }
}

async function joinQueue() {
  setText('student-message', '');
  const result = await callApi('POST', '/api/tickets');
  if (result.status === 201 || result.status === 200) {
    showTicket(result.data.ticket);
  } else if (result.status === 409) {
    setText('student-message', 'The queue is closed for new tickets right now.');
  } else {
    setText('student-message', 'Could not join the queue. Please try again.');
  }
}

async function cancelMyTicket() {
  const ticketId = document.getElementById('ticket-card').dataset.ticketId;
  if (!window.confirm('Leave the queue? You will lose your place.')) {
    return;
  }
  const result = await callApi('POST', `/api/tickets/${ticketId}/cancel`);
  if (result.status === 200) {
    setText('student-message', 'You left the queue.');
    showNoTicket();
  } else {
    setText('student-message', 'Could not leave the queue - you may have just been called.');
    await refreshMyTicket();
  }
}

async function initStudentPage() {
  const me = await callApi('GET', '/api/auth/me');
  if (me.status !== 200 || me.data.user.role !== 'STUDENT') {
    window.location.href = '/login.html';
    return;
  }
  setText('username', me.data.user.username);
  document.getElementById('logout-button').addEventListener('click', signOut);
  document.getElementById('join-button').addEventListener('click', joinQueue);
  document.getElementById('cancel-button').addEventListener('click', cancelMyTicket);

  await refreshMyTicket();
  setInterval(refreshMyTicket, POLL_INTERVAL_MS);
}

// ---------- Employee page ----------

let employeeCounterId = null;
let employeeCurrentTicket = null;

const STATUS_TEXT = { CALLED: 'Called - waiting for the student', IN_SERVICE: 'In service' };

// The one big button changes with the state: Call next -> Start service -> Complete.
function showEmployeeAction(counter, ticket) {
  const button = document.getElementById('action-button');
  // A paused counter cannot call next, but must still finish the ticket it already has.
  if (!counter || (!counter.active && !ticket)) {
    button.hidden = true;
    return;
  }
  button.hidden = false;
  if (!ticket) {
    button.textContent = 'Call next';
    button.dataset.action = 'call-next';
  } else if (ticket.status === 'CALLED') {
    button.textContent = 'Start service';
    button.dataset.action = 'start';
  } else {
    button.textContent = 'Complete';
    button.dataset.action = 'complete';
  }
}

function showCounterOverview(overview) {
  const { counter, currentTicket, waitingCount } = overview;
  setText('waiting-count', String(waitingCount));
  show('no-counter', !counter);
  show('counter-paused', Boolean(counter) && !counter.active);
  setText('counter-name', counter ? counter.name : 'No counter');
  employeeCounterId = counter ? counter.id : null;
  employeeCurrentTicket = currentTicket;

  show('current-ticket', Boolean(currentTicket));
  show('idle', Boolean(counter) && counter.active && !currentTicket);
  if (currentTicket) {
    setText('current-number', `#${currentTicket.ticketNumber}`);
    setText('current-status', STATUS_TEXT[currentTicket.status]);
    setText('current-student', `Student: ${currentTicket.studentUsername}`);
    document.getElementById('current-ticket').dataset.status = currentTicket.status;
  }
  showEmployeeAction(counter, currentTicket);
}

async function refreshCounter() {
  try {
    const result = await callApi('GET', '/api/counters/me');
    if (result.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    if (result.status !== 200) {
      markFresh(false);
      return;
    }
    showCounterOverview(result.data);
    markFresh(true);
  } catch {
    markFresh(false);
  }
}

async function runEmployeeAction() {
  setText('employee-message', '');
  const action = document.getElementById('action-button').dataset.action;
  let result;
  if (action === 'call-next') {
    result = await callApi('POST', `/api/counters/${employeeCounterId}/call-next`);
    if (result.status === 204) {
      setText('employee-message', 'Nobody is waiting.');
    }
  } else {
    result = await callApi('POST', `/api/tickets/${employeeCurrentTicket.id}/${action}`);
  }
  if (result.status >= 400) {
    const message = result.data && result.data.error ? result.data.error.message : 'Action failed.';
    setText('employee-message', message);
  }
  await refreshCounter();
}

async function initEmployeePage() {
  const me = await callApi('GET', '/api/auth/me');
  if (me.status !== 200 || me.data.user.role !== 'EMPLOYEE') {
    window.location.href = '/login.html';
    return;
  }
  setText('username', me.data.user.username);
  document.getElementById('logout-button').addEventListener('click', signOut);
  document.getElementById('action-button').addEventListener('click', runEmployeeAction);

  await refreshCounter();
  setInterval(refreshCounter, POLL_INTERVAL_MS);
}

// ---------- Manager page ----------

let shownOffice = ''; // the overview now on screen, so unchanged data is not drawn again

function createButton(text, className, onClick) {
  const button = document.createElement('button');
  button.textContent = text;
  button.className = className;
  button.addEventListener('click', onClick);
  return button;
}

function createText(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function showEntry(entryOpen) {
  setText('entry-status', entryOpen ? 'Queue is open' : 'Queue is closed');
  setText('entry-detail', entryOpen ? 'Students can join.' : 'Nobody new can join. Students already waiting keep their place.');
  const button = document.getElementById('entry-button');
  button.textContent = entryOpen ? 'Close the queue' : 'Open the queue';
  button.onclick = () => runManagerAction('PUT', '/api/office/entry', { entryOpen: !entryOpen });
}

// The drop-down that decides who works at a counter.
function createEmployeeSelect(counter, users) {
  const select = document.createElement('select');
  select.id = `employee-for-counter-${counter.id}`;
  select.add(new Option('Nobody', ''));
  for (const user of users.filter((u) => u.role === 'EMPLOYEE')) {
    select.add(new Option(user.username, String(user.id)));
  }
  select.value = counter.employeeId === null ? '' : String(counter.employeeId);
  select.addEventListener('change', () => {
    const employeeId = select.value === '' ? null : Number(select.value);
    select.blur(); // lets the next refresh draw the new state
    runManagerAction('PATCH', `/api/counters/${counter.id}`, { employeeId });
  });
  return select;
}

function createCounterCard(counter, users) {
  const card = createText('section', 'card', '');
  card.append(createText('p', 'status', `${counter.name}: ${counter.active ? 'active' : 'paused'}`));
  const serving = counter.currentTicketNumber === null ? 'No ticket right now.' : `Serving ticket #${counter.currentTicketNumber}.`;
  card.append(createText('p', 'detail', serving));

  const label = createText('label', '', 'Employee');
  label.htmlFor = `employee-for-counter-${counter.id}`;
  card.append(label, createEmployeeSelect(counter, users));

  const change = () => runManagerAction('PATCH', `/api/counters/${counter.id}`, { active: !counter.active });
  card.append(createButton(counter.active ? 'Pause counter' : 'Activate counter', counter.active ? 'secondary' : 'primary', change));
  return card;
}

function createUserRow(user) {
  const row = createText('div', 'user-row', '');
  row.append(createText('span', '', `${user.username} (${user.role.toLowerCase()})`));
  if (user.role !== 'MANAGER') {
    const newRole = user.role === 'STUDENT' ? 'EMPLOYEE' : 'STUDENT';
    const change = () => runManagerAction('PUT', `/api/users/${user.id}/role`, { role: newRole });
    row.append(createButton(`Make ${newRole.toLowerCase()}`, 'link', change));
  }
  return row;
}

function showOffice(office) {
  setText('waiting-count', String(office.waitingCount));
  showEntry(office.entryOpen);
  const newOffice = JSON.stringify(office);
  // Do not redraw the lists while the manager has a drop-down open, or it would close under their finger.
  if (newOffice === shownOffice || document.activeElement.tagName === 'SELECT') {
    return;
  }
  shownOffice = newOffice;
  document.getElementById('counter-list').replaceChildren(...office.counters.map((c) => createCounterCard(c, office.users)));
  document.getElementById('user-list').replaceChildren(...office.users.map(createUserRow));
}

async function refreshOffice() {
  try {
    const result = await callApi('GET', '/api/office');
    if (result.status === 401) {
      window.location.href = '/login.html';
      return;
    }
    if (result.status !== 200) {
      markFresh(false);
      return;
    }
    showOffice(result.data);
    markFresh(true);
  } catch {
    markFresh(false);
  }
}

async function runManagerAction(method, path, body) {
  setText('manager-message', '');
  const result = await callApi(method, path, body);
  if (result.status >= 400) {
    const message = result.data && result.data.error ? result.data.error.message : 'Action failed.';
    setText('manager-message', message);
    shownOffice = ''; // draw again, so a refused drop-down choice jumps back
  }
  await refreshOffice();
}

async function initManagerPage() {
  const me = await callApi('GET', '/api/auth/me');
  if (me.status !== 200 || me.data.user.role !== 'MANAGER') {
    window.location.href = '/login.html';
    return;
  }
  setText('username', me.data.user.username);
  document.getElementById('logout-button').addEventListener('click', signOut);

  await refreshOffice();
  setInterval(refreshOffice, POLL_INTERVAL_MS);
}
