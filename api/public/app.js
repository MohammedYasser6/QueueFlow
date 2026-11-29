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
  return role === 'STUDENT' ? '/student.html' : '/employee.html';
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
