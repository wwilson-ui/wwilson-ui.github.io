// ==========================================
// ClassCast - Unified Logic with Super Admin, Filters & Full Screen
// ==========================================

let sb = null;
let currentUser = null;
let googleProviderToken = sessionStorage.getItem('googleClassroomToken') || null; 

// SUPER ADMIN DEFINITION
const MAIN_ADMIN = 'wwilson@mtps.us'; 

let userPerms = { isTeacher: false, isSuperAdmin: false, email: '' };

let currentAssignmentId = null;
let activeQuestions = [];
let answeredCheckpoints = [];
let sessionStartTime = null;
let editingAssignmentId = null;
let maxReachedTime = 0; 
let rewindCount = 0; 
let studentSessionAnswers = {};
let currentActiveQuestionId = null; 
let previousTotalTime = 0; 
let realtimeSubscription = null; 
let lastSkipTime = -999; // Track last skip to prevent infinite loops
let assignmentCompleted = false;   // once true, every later save keeps status 'completed'
let resumeFromSecond = 0;          // where to put the player when the audio is ready

// Progress View State
let filterNeedsGrading = false;
let currentProgressData = [];
let currentProgressQuestions = [];

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.supabase !== 'undefined') {
        const url = window.SUPABASE_URL || 'https://mvxuubwbtkhdbhuadxtu.supabase.co';
        const key = window.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12eHV1YndidGtoZGJodWFkeHR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzExODQyMDgsImV4cCI6MjA4Njc2MDIwOH0.FzsVt0bmWnrc3pYUWfJyS-9PE9oJY1ZzoGbax3q_LGk';
        sb = window.supabase.createClient(url, key);
        
        sb.auth.onAuthStateChange((event, session) => {
            if (session && session.provider_token) {
                googleProviderToken = session.provider_token;
                sessionStorage.setItem('googleClassroomToken', session.provider_token);
            }
        });
    } else {
        alert('Supabase not loaded. Check config.js path.');
        return;
    }

    await checkUser();
    
    const player = document.getElementById('audioPlayer');
    if(player) {
        player.addEventListener('timeupdate', handleAudioTimeUpdate);
        player.addEventListener('seeking', () => { 
            if (window.currentAssignment?.allow_skip_ahead === true) return;
            if(player.currentTime > maxReachedTime + 1) player.currentTime = maxReachedTime; 
        });
        const playSVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left: 2px;"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;
        const pauseSVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
        
        player.addEventListener('play', () => { 
            if(!sessionStartTime) sessionStartTime = new Date(); 
            const playBtn = document.getElementById('playPauseBtn');
            if (playBtn) playBtn.innerHTML = pauseSVG; 
        });
        player.addEventListener('pause', () => { 
            const playBtn = document.getElementById('playPauseBtn');
            if (playBtn) playBtn.innerHTML = playSVG; 
        });
        player.addEventListener('loadedmetadata', () => {
            if (currentAssignmentId && resumeFromSecond > 0 && resumeFromSecond < player.duration - 2) {
                player.currentTime = resumeFromSecond;
                const td = document.getElementById('currentTimeDisplay'); if (td) td.innerText = formatTime(resumeFromSecond);
                const sc = document.getElementById('audioScrubber'); if (sc) sc.value = Math.floor(resumeFromSecond);
                showResumeToast(resumeFromSecond);
            }
            resumeFromSecond = 0;
            const scrubber = document.getElementById('audioScrubber');
            const durDisplay = document.getElementById('durationDisplay');
            if (scrubber) scrubber.max = Math.floor(player.duration);
            if (durDisplay) durDisplay.innerText = formatTime(player.duration);
        });
        player.addEventListener('ended', handleAudioComplete);
    }
    // Save their spot when they close the tab, switch away, or the laptop sleeps
    document.addEventListener('visibilitychange', () => {
        const pl = document.getElementById('audioPlayer');
        if (document.visibilityState === 'hidden' && currentAssignmentId && pl && pl.currentTime > 0) {
            logProgress(Math.floor(pl.currentTime), 'in_progress');
        }
    });
});

function showResumeToast(sec) {
    const t = document.createElement('div');
    t.textContent = `▶ Picking up where you left off (${formatTime(sec)})`;
    t.style.cssText = 'position:fixed; bottom:24px; left:50%; transform:translateX(-50%); background:#1e8e3e; color:#fff; padding:10px 18px; border-radius:8px; z-index:7000; font-weight:bold; box-shadow:0 4px 12px rgba(0,0,0,0.25);';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4000);
}

function switchView(viewId) {
    document.querySelectorAll('.view-section').forEach(el => el.classList.add('hidden'));
    const view = document.getElementById(viewId);
    if(view) {
        view.classList.remove('hidden');
        view.style.display = 'block'; 
    }
    if (viewId === 'teacherView') window.switchAdminPanel('admin-assignments');
    if (viewId === 'studentView') loadStudentClasses();
}

window.toggleAdminView = function() {
    const teacherView = document.getElementById('teacherView');
    if (!teacherView.classList.contains('hidden')) {
        switchView('studentView');
    } else {
        switchView('teacherView');
    }
};

window.switchAdminPanel = function(panelId, event = null) {
    document.querySelectorAll('.admin-panel').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.admin-nav-btn').forEach(b => b.classList.remove('active'));
    
    document.getElementById(panelId).classList.add('active');
    if(event) event.currentTarget.classList.add('active');
    else document.querySelector(`[onclick*="${panelId}"]`).classList.add('active');

    if (panelId === 'admin-assignments') { loadTeacherAssignments(); populateClassCheckboxes(); }    
    if (panelId === 'admin-progress') loadTeacherProgress();
    if (panelId === 'admin-classes') loadManageClasses();
    if (panelId === 'admin-files') loadManageFiles();
    if (panelId === 'admin-super') loadSuperAdminTeachers();
    
    if (panelId !== 'admin-progress' && realtimeSubscription) {
        sb.removeChannel(realtimeSubscription);
        document.getElementById('liveUpdateBadge').classList.add('hidden');
    }
};

window.toggleAudioSourceUI = function() {
    const sourceType = document.querySelector('input[name="audioSourceType"]:checked').value;
    if (sourceType === 'upload') {
        document.getElementById('audioUploadContainer').classList.remove('hidden');
        document.getElementById('audioDropboxContainer').classList.add('hidden');
    } else {
        document.getElementById('audioUploadContainer').classList.add('hidden');
        document.getElementById('audioDropboxContainer').classList.remove('hidden');
    }
};

window.toggleSubsparkOptions = function() {
    const isChecked = document.getElementById('autoCreateSubspark').checked;
    const container = document.getElementById('subsparkInitialPostContainer');
    if (isChecked) { container.classList.remove('hidden'); } else { container.classList.add('hidden'); }
};

window.togglePlayPause = function() {
    const player = document.getElementById('audioPlayer');
    if (player.paused) player.play();
    else player.pause();
};

window.rewindAudio = function() {
    const player = document.getElementById('audioPlayer');
    player.currentTime = Math.max(0, player.currentTime - 10);
    rewindCount++;
    const qModal = document.getElementById('questionModal');
    if(qModal) qModal.classList.add('hidden');
    currentActiveQuestionId = null; 
};

const playSpeeds = [1, 1.25, 1.5, 0.75];
let currentSpeedIndex = 0;
window.cycleSpeed = function() {
    currentSpeedIndex = (currentSpeedIndex + 1) % playSpeeds.length;
    const newSpeed = playSpeeds[currentSpeedIndex];
    document.getElementById('audioPlayer').playbackRate = newSpeed;
    document.getElementById('speedToggleBtn').innerText = newSpeed + 'x';
};

window.scrubAudio = function(e) {
    const player = document.getElementById('audioPlayer');
    let targetTime = parseInt(e.target.value);
    const allowSkipAhead = window.currentAssignment?.allow_skip_ahead === true;
    if (!allowSkipAhead && targetTime > maxReachedTime + 1) {
        targetTime = maxReachedTime;
        e.target.value = maxReachedTime;
    }
    player.currentTime = targetTime;
    const qModal = document.getElementById('questionModal');
    if(qModal) qModal.classList.add('hidden');
    currentActiveQuestionId = null;  
};

// Credit for one answer: 1 = full, 0.5 = partial, 0 = none (older answers only have isCorrect)
function creditOf(ans) {
    if (!ans) return 0;
    if (typeof ans.credit === 'number') return ans.credit;
    return ans.isCorrect === true ? 1 : 0;
}
function fmtPts(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

// Date boxes use your local time; the database stores an exact moment (UTC). Convert both ways.
function localInputToISO(v) { return v ? new Date(v).toISOString() : null; }
function isoToLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(d)) return '';
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function fmtWhen(iso) { return new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }

function formatTime(seconds) {
    if (isNaN(seconds)) return "0:00";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

async function checkUser() {
    try {
        const { data: { session } } = await sb.auth.getSession();
        const authSection = document.getElementById('authSection');
        const adminToggle = document.getElementById('adminToggle');
        const superAdminBtn = document.getElementById('superAdminNavBtn');
        
        if (session) {
            currentUser = session.user;
            const safeEmail = (currentUser?.email || '').toLowerCase();
            userPerms.email = safeEmail;
            
            // [NEW] SELF-HEALING PROFILE SYNC:
            // This guarantees the Teacher has a profile in Spark's shared database
            // so that "Create First Post" doesn't fail a foreign-key database constraint.
            const { error: profError } = await sb.from('profiles').upsert({
                id: session.user.id,
                email: safeEmail,
                username: safeEmail.split('@')[0]
            }, { onConflict: 'id' });
            if (profError) console.error("Profile Sync Error (Spark):", profError);

            const { data: teacherRecord } = await sb.from('classcast_teachers').select('*').eq('email', safeEmail).single();
            
            userPerms.isSuperAdmin = (safeEmail === MAIN_ADMIN);
            userPerms.isTeacher = !!teacherRecord || userPerms.isSuperAdmin;
            
            if (superAdminBtn) {
                if (userPerms.isSuperAdmin) {
                    superAdminBtn.classList.remove('hidden'); 
                    superAdminBtn.style.display = 'block';
                } else {
                    superAdminBtn.classList.add('hidden');
                    superAdminBtn.style.display = 'none';
                }
            }
            if (adminToggle) adminToggle.style.display = userPerms.isTeacher ? 'block' : 'none';
            
            if (authSection) {
                authSection.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span style="font-weight: 600; font-size: 0.9rem;">${safeEmail.split('@')[0]}</span>
                        <button onclick="signOut()" class="logout-btn">Log Out</button>
                    </div>`;
            }
            
            if (userPerms.isTeacher) { switchView('teacherView'); } else { switchView('studentView'); }
        } else {
            currentUser = null;
            googleProviderToken = null;
            sessionStorage.removeItem('googleClassroomToken');
            if (adminToggle) adminToggle.style.display = 'none';
            if (authSection) authSection.innerHTML = ''; 
            const loginBtnWrapper = document.getElementById('loginBtnWrapper');
            if (loginBtnWrapper) loginBtnWrapper.innerHTML = `<button onclick="signIn()" class="google-btn">Sign in with Google</button>`;
            switchView('loginView');
        }
    } catch (err) { console.error("Auth error:", err); }
}

window.signIn = async function() { 
    await sb.auth.signInWithOAuth({ 
        provider: 'google', 
        options: { 
            scopes: 'https://www.googleapis.com/auth/classroom.courses.readonly https://www.googleapis.com/auth/classroom.rosters.readonly https://www.googleapis.com/auth/classroom.profile.emails',
            redirectTo: window.location.origin + window.location.pathname, 
            queryParams: { prompt: 'consent', hd: 'mtps.us' } 
        } 
    }); 
};

window.signOut = async function() { 
    sessionStorage.removeItem('googleClassroomToken');
    await sb.auth.signOut(); 
    window.location.reload(); 
};

function escapeHTML(str) { 
    if (str === null || str === undefined) return '';
    return String(str).replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); 
}

// ================= LINKS BUILDER =================
window.addLinkRow = function(linkData = null) {
    const list = document.getElementById('linksBuilderList');
    const div = document.createElement('div');
    div.className = 'link-row-item';
    div.style.display = "flex"; div.style.gap = "10px"; div.style.marginBottom = "10px";
    
    let titleVal = linkData ? escapeHTML(linkData.title) : '';
    let urlVal = linkData ? escapeHTML(linkData.url) : '';

    div.innerHTML = `
        <input type="text" class="l-title" value="${titleVal}" placeholder="Link Title (e.g. Chapter 1 PDF)" style="flex:1; margin:0;">
        <input type="url" class="l-url" value="${urlVal}" placeholder="https://..." style="flex:2; margin:0;">
        <button type="button" class="danger-btn" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(div);
};

window.addQuestionRow = function(type, qDataOrTimestamp = null) {
    const list = document.getElementById('questionsBuilderList');
    const id = Date.now() + Math.random().toString().slice(2, 6);
    const div = document.createElement('div');
    div.className = 'question-row-item';
    div.setAttribute('data-type', type); 
    if (qDataOrTimestamp && typeof qDataOrTimestamp === 'object' && qDataOrTimestamp.id) div.setAttribute('data-qid', qDataOrTimestamp.id);
    div.style.border = "1px solid #ccc"; div.style.padding = "10px"; div.style.marginBottom = "10px"; div.style.borderRadius = "4px"; div.style.background = "#fff";

    // Handle both qData object and simple timestamp number
    let qData = null;
    if (typeof qDataOrTimestamp === 'number') {
        // It's a timestamp - create qData object
        qData = { trigger_second: qDataOrTimestamp };
    } else if (typeof qDataOrTimestamp === 'object') {
        // It's a full qData object
        qData = qDataOrTimestamp;
    }

    let timeVal = qData && qData.trigger_second ? qData.trigger_second : '';
    let textVal = qData && qData.question_text ? escapeHTML(qData.question_text) : '';

    let headerHtml = `
        <div style="display:flex; gap:10px; margin-bottom:10px; align-items:center;">
            <span style="font-weight:bold; background:#555; color:white; padding:2px 6px; border-radius:4px; font-size:0.7rem; text-transform:uppercase;">${type}</span>
            <input type="number" class="q-time" value="${timeVal}" placeholder="Time (s)" style="width: 80px; margin:0;" min="0">
            <input type="text" class="q-text" value="${textVal}" placeholder="Question prompt..." style="flex:1; margin:0;">
            <button type="button" class="danger-btn" onclick="this.parentElement.parentElement.remove()">X</button>
        </div>
    `;

    let bodyHtml = '';
    let parsedOptions = null; let parsedCorrectAnswer = null;
    if (qData) {
        if (typeof qData.options === 'object') parsedOptions = qData.options;
        else if (typeof qData.options === 'string') { try { parsedOptions = JSON.parse(qData.options); } catch(e) {} }
        if (typeof qData.correct_answer === 'object') parsedCorrectAnswer = qData.correct_answer;
        else if (typeof qData.correct_answer === 'string') { try { parsedCorrectAnswer = JSON.parse(qData.correct_answer); } catch(e) { parsedCorrectAnswer = qData.correct_answer; } }
    }

    if (type === 'mc') {
        let opts = parsedOptions || {a:'', b:'', c:'', d:''};
        let ans = parsedCorrectAnswer || 'a'; 
        bodyHtml = `
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; padding-left:70px; font-size: 0.9rem;">
                <div><label><input type="radio" name="mc_${id}" value="a" ${ans==='a'?'checked':''}> A:</label> <input type="text" class="opt-a" value="${escapeHTML(opts.a)}" style="width:75%; margin:0; padding:4px;"></div>
                <div><label><input type="radio" name="mc_${id}" value="b" ${ans==='b'?'checked':''}> B:</label> <input type="text" class="opt-b" value="${escapeHTML(opts.b)}" style="width:75%; margin:0; padding:4px;"></div>
                <div><label><input type="radio" name="mc_${id}" value="c" ${ans==='c'?'checked':''}> C:</label> <input type="text" class="opt-c" value="${escapeHTML(opts.c)}" style="width:75%; margin:0; padding:4px;"></div>
                <div><label><input type="radio" name="mc_${id}" value="d" ${ans==='d'?'checked':''}> D:</label> <input type="text" class="opt-d" value="${escapeHTML(opts.d)}" style="width:75%; margin:0; padding:4px;"></div>
            </div>`;
    } else if (type === 'tf') {
        let ans = parsedCorrectAnswer || 'true';
        bodyHtml = `<div style="padding-left:70px; font-size: 0.9rem;"><strong>Correct Answer: </strong><label style="margin-right:15px;"><input type="radio" name="tf_${id}" value="true" ${ans==='true'?'checked':''}> True</label><label><input type="radio" name="tf_${id}" value="false" ${ans==='false'?'checked':''}> False</label></div>`;
    } else if (type === 'match') {
        let pairs = (parsedOptions && parsedOptions.pairs) ? parsedOptions.pairs : [{t:'',m:''}, {t:'',m:''}, {t:'',m:''}];
        bodyHtml = `
            <div style="padding-left:70px; font-size:0.85rem; color:#666;">
                <em>Enter exactly matching pairs. The system will shuffle them for the students automatically.</em>
                <div style="margin-top:5px;">Pair 1: <input type="text" class="p1-t" value="${escapeHTML(pairs[0]?.t)}" placeholder="Term" style="width:30%; padding:4px;"> = <input type="text" class="p1-m" value="${escapeHTML(pairs[0]?.m)}" placeholder="Match" style="width:30%; padding:4px;"></div>
                <div style="margin-top:5px;">Pair 2: <input type="text" class="p2-t" value="${escapeHTML(pairs[1]?.t)}" placeholder="Term" style="width:30%; padding:4px;"> = <input type="text" class="p2-m" value="${escapeHTML(pairs[1]?.m)}" placeholder="Match" style="width:30%; padding:4px;"></div>
                <div style="margin-top:5px;">Pair 3: <input type="text" class="p3-t" value="${escapeHTML(pairs[2]?.t)}" placeholder="Term" style="width:30%; padding:4px;"> = <input type="text" class="p3-m" value="${escapeHTML(pairs[2]?.m)}" placeholder="Match" style="width:30%; padding:4px;"></div>
            </div>`;
    }

    div.innerHTML = headerHtml + bodyHtml;
    list.appendChild(div);
};

window.editAssignment = async function(id) {
    editingAssignmentId = id;
    const { data: assignData } = await sb.from('classcast_assignments').select('*').eq('id', id).single();
    const { data: qData } = await sb.from('classcast_questions').select('*').eq('assignment_id', id);
    if(!assignData) return;

    document.getElementById('newAssignTitle').value = assignData.title;
    document.querySelectorAll('.class-checkbox').forEach(cb => cb.checked = false);
    document.querySelectorAll('.student-checkbox').forEach(cb => cb.checked = false);
    
    let targetClasses = []; let targetStudents = [];
    try { targetClasses = JSON.parse(assignData.target_class || '[]'); } catch(e) { targetClasses = [assignData.target_class]; }
    try { targetStudents = JSON.parse(assignData.target_students || '[]'); } catch(e) { targetStudents = []; }

    document.querySelectorAll('.class-checkbox').forEach(cb => {
        if (targetClasses.includes(cb.value)) {
            cb.checked = true;
            document.getElementById(`student-list-${cb.getAttribute('data-class-id')}`).style.display = 'block';
        }
    });

    document.querySelectorAll('.student-checkbox').forEach(cb => { if (targetStudents.includes(cb.value)) cb.checked = true; });

    document.querySelector('input[name="audioSourceType"][value="dropbox"]').checked = true;
    toggleAudioSourceUI();
    document.getElementById('newAssignAudioUrl').value = assignData.audio_url || '';
    document.getElementById('newAssignTranscript').value = assignData.transcript || '';
    if (document.getElementById('newAssignAllowSpeed')) document.getElementById('newAssignAllowSpeed').checked = assignData.allow_speed !== false;
    if (document.getElementById('newAssignAllowSkipAhead')) document.getElementById('newAssignAllowSkipAhead').checked = assignData.allow_skip_ahead === true;

    document.getElementById('existingSubsparkUrl').value = assignData.subspark_url || '';
    document.getElementById('autoCreateSubspark').checked = false;
    toggleSubsparkOptions();

    document.getElementById('linksBuilderList').innerHTML = '';
    let links = [];
    try { links = JSON.parse(assignData.additional_links || '[]'); } catch(e) {}
    links.forEach(l => addLinkRow(l));

    document.getElementById('questionsBuilderList').innerHTML = '';
    if (qData) qData.forEach(q => addQuestionRow(q.question_type || 'open', q));

    // FIXED: Load skip zones when editing
    currentSkipZones = [];
    if (assignData.skip_zones) {
        try {
            // Handle if it's stored as a string
            if (typeof assignData.skip_zones === 'string') {
                currentSkipZones = JSON.parse(assignData.skip_zones);
            } else if (Array.isArray(assignData.skip_zones)) {
                currentSkipZones = assignData.skip_zones;
            }
        } catch(e) {
            console.error('Error loading skip zones:', e);
            currentSkipZones = [];
        }
    }
    // Drop duplicate zones saved by the old bug (same start and end)
    const seenZones = new Set();
    currentSkipZones = currentSkipZones.filter(z => {
        const key = Math.round(z.start) + '-' + Math.round(z.end);
        if (seenZones.has(key)) return false;
        seenZones.add(key); delete z.regionId; return true;
    });
    renderSkipZones(); // Display the loaded skip zones

    // FEATURE 4: Load dates when editing
    document.getElementById('newAssignOpenDate').value = isoToLocalInput(assignData.open_date);
    document.getElementById('newAssignCloseDate').value = isoToLocalInput(assignData.close_date);

    const editStatus = assignData.status || 'published';
    document.getElementById('publishBtn').innerText = editStatus === 'published' ? 'Update Assignment' : 'Publish Assignment';
    const draftBtn = document.getElementById('saveDraftBtn');
    if (draftBtn) draftBtn.innerText = editStatus === 'published' ? '💾 Unpublish to Draft' : '💾 Save Draft';
    document.getElementById('cancelEditBtn').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.cancelEdit = function() {
    editingAssignmentId = null;
    document.getElementById('publishBtn').innerText = 'Publish Assignment';
    if (document.getElementById('saveDraftBtn')) document.getElementById('saveDraftBtn').innerText = '💾 Save as Draft';
    document.getElementById('cancelEditBtn').classList.add('hidden');
    document.getElementById('newAssignTitle').value = '';
    
    document.querySelectorAll('.class-checkbox').forEach(cb => {
        cb.checked = false;
        const sl = document.getElementById(`student-list-${cb.getAttribute('data-class-id')}`); if (sl) sl.style.display = 'none';
    });
    document.querySelectorAll('.student-checkbox').forEach(cb => cb.checked = false);
    
    if(document.getElementById('newAssignAudioFile')) document.getElementById('newAssignAudioFile').value = '';
    document.getElementById('newAssignAudioUrl').value = '';
    document.getElementById('newAssignTranscript').value = '';
    document.getElementById('questionsBuilderList').innerHTML = '';
    document.getElementById('linksBuilderList').innerHTML = '';
    
    document.getElementById('existingSubsparkUrl').value = '';
    document.getElementById('autoCreateSubspark').checked = false;
    toggleSubsparkOptions();
    
    document.querySelector('input[name="audioSourceType"][value="upload"]').checked = true;
    toggleAudioSourceUI();
};

window.saveNewAssignment = async function(asDraft = false) {
    const publishBtn = document.getElementById(asDraft ? 'saveDraftBtn' : 'publishBtn');
    const publishBtnLabel = publishBtn.innerText;
    const title = document.getElementById('newAssignTitle').value;
    const transcript = document.getElementById('newAssignTranscript').value;
    const sourceType = document.querySelector('input[name="audioSourceType"]:checked').value;
    
    const selectedClasses = Array.from(document.querySelectorAll('.class-checkbox:checked')).map(cb => cb.value);
    const selectedStudents = Array.from(document.querySelectorAll('.student-checkbox:checked')).map(cb => cb.value);
    
    if (!title) return alert("A title is required.");
    if (!asDraft && selectedClasses.length === 0) return alert("Pick at least one Target Class to publish. (Use Save as Draft to save without classes.)");

    const linkRows = document.querySelectorAll('.link-row-item');
    const finalLinks = [];
    linkRows.forEach(row => {
        const t = row.querySelector('.l-title').value.trim();
        const u = row.querySelector('.l-url').value.trim();
        if (t && u) finalLinks.push({ title: t, url: u });
    });

    let finalAudioUrl = '';
    try {
        publishBtn.disabled = true; publishBtn.innerText = asDraft ? 'Saving draft...' : 'Publishing...';

        if (sourceType === 'upload') {
            const file = document.getElementById('newAssignAudioFile').files[0];
            if (!file && !editingAssignmentId) { alert("Select audio file."); publishBtn.disabled=false; publishBtn.innerText='Publish'; return; }
            if (file) {
                const uniqueName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${file.name.split('.').pop()}`;
                const { error } = await sb.storage.from('audio-files').upload(uniqueName, file);
                if (error) throw error;
                finalAudioUrl = sb.storage.from('audio-files').getPublicUrl(uniqueName).data.publicUrl;
            } else {
                finalAudioUrl = document.getElementById('newAssignAudioUrl').value;
            }
        } else {
            let dropboxUrl = document.getElementById('newAssignAudioUrl').value;
            if (!dropboxUrl && !editingAssignmentId) { alert("Paste Dropbox URL."); publishBtn.disabled=false; publishBtn.innerText='Publish'; return; }
            finalAudioUrl = dropboxUrl.includes('dropbox.com') ? dropboxUrl.replace('?dl=0', '').replace('?dl=1', '') + (dropboxUrl.includes('?') ? '&' : '?') + 'raw=1' : dropboxUrl;
        }

        let existingSpark = document.getElementById('existingSubsparkUrl');
        let finalSubSparkUrl = existingSpark ? existingSpark.value : ''; 
        
        // --- UPDATED SUB-SPARK CREATION WITH ERROR CAPTURING ---
        if (document.getElementById('autoCreateSubspark').checked && !editingAssignmentId) {
            const { data: newSub, error: subError } = await sb.from('subreddits').insert([{ name: title, created_by: currentUser.id }]).select().single();
            if (subError) throw new Error("Subreddit Creation Error: " + subError.message);
            
            const postText = document.getElementById('subsparkFirstPostText').value;
            if (postText) {
                const imgVal = document.getElementById('subsparkFirstPostPhoto').value;
                const linkVal = document.getElementById('subsparkFirstPostLink').value;
                
                const { error: postError } = await sb.from('posts').insert([{ 
                    title: `Discussion: ${title}`, 
                    content: postText, 
                    image_url: imgVal || null,
                    url: linkVal || null,
                    subreddit_id: newSub.id, 
                    user_id: currentUser.id 
                }]);
                
                if (postError) throw new Error("Spark First Post Error: " + postError.message);
            }
            finalSubSparkUrl = `https://wwilson-ui.github.io/r/Spark/?sub=${newSub.id}`;
        }

        let newId;
        const assignPayload = {
            title: title, 
            target_class: JSON.stringify(selectedClasses), 
            target_students: JSON.stringify(selectedStudents), 
            audio_url: finalAudioUrl, 
            subspark_url: finalSubSparkUrl, 
            transcript: transcript, 
            allow_speed: document.getElementById('newAssignAllowSpeed')?.checked || false,
            allow_skip_ahead: document.getElementById('newAssignAllowSkipAhead')?.checked || false,
            additional_links: JSON.stringify(finalLinks),
            skip_zones: currentSkipZones,
            open_date: localInputToISO(document.getElementById('newAssignOpenDate').value),
            close_date: localInputToISO(document.getElementById('newAssignCloseDate').value),
            is_manually_closed: false,
            status: asDraft ? 'draft' : 'published'
        };

        if (editingAssignmentId) {
            const { error: updErr } = await sb.from('classcast_assignments').update(assignPayload).eq('id', editingAssignmentId);
            if (updErr) throw new Error("Could not save assignment: " + updErr.message);
            newId = editingAssignmentId;
        } else {
            const { data: assignData, error: insErr } = await sb.from('classcast_assignments').insert([{ ...assignPayload, teacher_email: userPerms.email }]).select();
            if (insErr || !assignData || !assignData[0]) throw new Error("Could not save assignment: " + (insErr ? insErr.message : 'no row returned'));
            newId = assignData[0].id;
        }

        const questionsToInsert = [];
        document.querySelectorAll('.question-row-item').forEach(row => {
            const type = row.getAttribute('data-type') || 'open';
            const time = row.querySelector('.q-time').value;
            const text = row.querySelector('.q-text').value;

            if (time && text) {
                let options = null; let correctAnswer = null;
                if (type === 'mc') {
                    options = { a: row.querySelector('.opt-a').value, b: row.querySelector('.opt-b').value, c: row.querySelector('.opt-c').value, d: row.querySelector('.opt-d').value };
                    correctAnswer = (row.querySelector(`input[type="radio"]:checked`) || {}).value || 'a';
                } else if (type === 'tf') {
                    correctAnswer = (row.querySelector(`input[type="radio"]:checked`) || {}).value || 'true';
                } else if (type === 'match') {
                    options = { pairs: [{ t: row.querySelector('.p1-t').value, m: row.querySelector('.p1-m').value }, { t: row.querySelector('.p2-t').value, m: row.querySelector('.p2-m').value }, { t: row.querySelector('.p3-t').value, m: row.querySelector('.p3-m').value }] };
                    correctAnswer = options; 
                }
                const qRow = { assignment_id: newId, trigger_second: parseInt(time), question_text: text, question_type: type, options: options, correct_answer: correctAnswer };
                if (row.getAttribute('data-qid')) qRow.id = parseInt(row.getAttribute('data-qid'));
                questionsToInsert.push(qRow);
            }
        });

        // Existing questions are updated in place (same ID), so students' saved answers stay attached to them.
        const keepIds = questionsToInsert.filter(q => q.id).map(q => q.id);
        for (const q of questionsToInsert.filter(q => q.id)) {
            const { id, ...fields } = q;
            const { error: uErr } = await sb.from('classcast_questions').update(fields).eq('id', id).eq('assignment_id', newId);
            if (uErr) throw new Error("Assignment saved, but a question did not: " + uErr.message);
        }
        const brandNew = questionsToInsert.filter(q => !q.id);
        if (brandNew.length > 0) {
            const { error: qErr } = await sb.from('classcast_questions').insert(brandNew);
            if (qErr) throw new Error("Assignment saved, but the new questions did not: " + qErr.message);
        }
        if (editingAssignmentId) {
            // Remove only the questions you deleted in the editor
            const { data: existingQs } = await sb.from('classcast_questions').select('id').eq('assignment_id', newId);
            const removed = (existingQs || []).map(q => q.id).filter(id => !keepIds.includes(id));
            if (removed.length) {
                const { count } = await sb.from('classcast_progress').select('*', { count: 'exact', head: true }).eq('assignment_id', newId);
                if (!count || confirm(`You removed ${removed.length} question${removed.length > 1 ? 's' : ''}. Students' answers to ${removed.length > 1 ? 'them' : 'it'} will no longer show. Remove anyway?`)) {
                    const { error: dErr } = await sb.from('classcast_questions').delete().in('id', removed);
                    if (dErr) throw new Error("Could not remove deleted questions: " + dErr.message);
                }
            }
        }
        alert(asDraft ? "Draft saved! Students can't see it until you publish." : "Assignment published!"); cancelEdit(); loadTeacherAssignments();
        currentSkipZones = []; renderSkipZones(); // Add this line to clear the cuts

    } catch (error) { alert("Error: " + error.message); } 
    finally { publishBtn.disabled = false; publishBtn.innerText = publishBtnLabel; }
};

// ================= DRAFTS & LIBRARY =================
window.setAssignmentStatus = async function(id, status) {
    const msgs = { library: "Move this assignment to the Library? Students will no longer see it. Their scores stay saved.", draft: "Move this assignment back to Drafts? Students will no longer see it.", published: "Publish this assignment to its classes now?" };
    if (msgs[status] && !confirm(msgs[status])) return;
    const { error } = await sb.from('classcast_assignments').update({ status }).eq('id', id);
    if (error) return alert("Could not update: " + error.message);
    loadTeacherAssignments();
};

// Copies an assignment and its questions into a brand-new draft (no classes, dates, students or scores)
window.copyAssignment = async function(id, toLibrary = false) {
    try {
        const { data: src, error } = await sb.from('classcast_assignments').select('*').eq('id', id).single();
        if (error || !src) throw new Error(error ? error.message : 'Assignment not found');
        const { data: qs, error: qReadErr } = await sb.from('classcast_questions').select('*').eq('assignment_id', id);
        if (qReadErr) throw new Error(qReadErr.message);

        const copy = { ...src };
        ['id', 'created_at'].forEach(k => delete copy[k]);
        copy.teacher_email = userPerms.email;
        Object.assign(copy, {
            title: toLibrary ? src.title : src.title + ' (copy)',
            target_class: '[]', target_students: '[]',
            open_date: null, close_date: null,
            is_manually_closed: false,
            subspark_url: '',
            status: toLibrary ? 'library' : 'draft'
        });
        const { data: inserted, error: insErr } = await sb.from('classcast_assignments').insert([copy]).select();
        if (insErr) throw new Error(insErr.message);
        const newId = inserted[0].id;

        if (qs && qs.length) {
            const newQs = qs.map(q => { const c = { ...q }; delete c.id; c.assignment_id = newId; return c; });
            const { error: qErr } = await sb.from('classcast_questions').insert(newQs);
            if (qErr) throw new Error("Copied the assignment, but not its questions: " + qErr.message);
        }
        await loadTeacherAssignments();
        if (toLibrary) {
            alert(`Saved a copy of "${src.title}" to your Library.\n\nThe original is unchanged and still live for students. Use Show → 📚 Library to find the copy and its 🔗 Template Link.`);
            return;
        }
        editAssignment(newId);
        alert("Copied as a new draft. Pick this year's classes and dates, then Publish.");
    } catch (e) { alert("Copy failed: " + e.message); }
};

async function loadTeacherAssignments() {
    const tbody = document.getElementById('teacherAssignmentsTable');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;">Loading assignments...</td></tr>';
    
    const { data, error } = await sb.from('classcast_assignments')
        .select('*')
        .eq('teacher_email', userPerms.email)
        .order('created_at', { ascending: false });
        
    if (error) { tbody.innerHTML = `<tr><td colspan="3" style="color:red; text-align:center;">Error: ${error.message}</td></tr>`; return; }
    
    // Populate Folder Datalist & Filters
    const folders = [...new Set(data.map(a => a.folder_name || 'General'))].sort();
    const folderDatalist = document.getElementById('existingFolders');
    const folderFilter = document.getElementById('filterFolderSelect');
    
    if (folderDatalist) folderDatalist.innerHTML = folders.map(f => `<option value="${f}">`).join('');
    
    if (folderFilter && folderFilter.options.length <= 1) {
        folderFilter.innerHTML = '<option value="ALL">All Folders</option>' + 
            folders.map(f => `<option value="${f}">${f}</option>`).join('');
    }

    const selectedFolder = folderFilter ? folderFilter.value : 'ALL';
    const selectedClass = document.getElementById('filterClassSelect') ? document.getElementById('filterClassSelect').value : 'ALL';

    // Apply Filters
    const statusFilterEl = document.getElementById('filterStatusSelect');
    const selectedStatus = statusFilterEl ? statusFilterEl.value : 'ACTIVE';
    let filteredData = data.filter(a => {
        const st = a.status || 'published';
        let statusMatch = selectedStatus === 'ALL'
            || (selectedStatus === 'ACTIVE' && (st === 'published' || st === 'draft'))
            || st === selectedStatus;
        let folderMatch = selectedFolder === 'ALL' || (a.folder_name || 'General') === selectedFolder;
        let classMatch = selectedClass === 'ALL' || (a.target_class && a.target_class.includes(selectedClass));
        return statusMatch && folderMatch && classMatch;
    });

    if (filteredData.length === 0) { 
        tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;">No assignments found for these filters.</td></tr>'; 
        return; 
    }
    
    tbody.innerHTML = filteredData.map(a => {
        const isClosed = a.is_manually_closed || false;
        const isOpen = !isClosed;
        const st = a.status || 'published';
        const nowD = new Date();
        const schedBadge = st !== 'published' ? ''
            : (a.open_date && new Date(a.open_date) > nowD) ? `<span style="font-size:0.75rem; background:#ede7f6; color:#4527a0; padding:2px 6px; border-radius:4px; margin-left:6px;" title="Students can't see it until then">⏰ Opens ${fmtWhen(a.open_date)}</span>`
            : (a.close_date && new Date(a.close_date) < nowD) ? `<span style="font-size:0.75rem; background:#eceff1; color:#455a64; padding:2px 6px; border-radius:4px; margin-left:6px;" title="Past its close date, so students can't see it">⌛ Closed ${fmtWhen(a.close_date)}</span>`
            : '';
        const statusBadge = schedBadge + (st === 'draft'
            ? '<span style="font-size:0.75rem; background:#fff3cd; color:#7a5d00; padding:2px 6px; border-radius:4px; margin-left:6px;">📝 Draft</span>'
            : st === 'library'
            ? '<span style="font-size:0.75rem; background:#e3f2fd; color:#0d47a1; padding:2px 6px; border-radius:4px; margin-left:6px;">📚 Library</span>'
            : '');
        const toggleHtml = st === 'published' ? `
                    <label class="toggle-switch" style="margin: 0;">
                        <input type="checkbox" ${isOpen ? 'checked' : ''} onchange="toggleAssignmentStatus('${a.id}', this.checked)">
                        <span class="toggle-slider"></span>
                        <span class="toggle-label" style="color: ${isOpen ? '#4caf50' : '#d32f2f'};">${isOpen ? 'Open' : 'Closed'}</span>
                    </label>` : '';
        const speedOn = a.allow_speed !== false, skipOn = a.allow_skip_ahead === true;
        const safeTitle = escapeHTML(a.title).replace(/'/g, "\\'");
        const menuItems = [
            st === 'published' ? `<button class="cc-menu-item" onclick="ccCloseMenus(); if(confirm('Save a copy of this assignment to your Library?\\n\\nThe original stays exactly as it is and stays live for students.')) copyAssignment('${a.id}', true)">📚 Save copy to Library<small>Original stays live and unchanged</small></button>` : '',
            st === 'draft' ? `<button class="cc-menu-item" onclick="ccCloseMenus(); setAssignmentStatus('${a.id}','library')">📚 Move to Library<small>Keep it as a template</small></button>` : '',
            st === 'library' ? `<button class="cc-menu-item" onclick="ccCloseMenus(); copyTemplateLink('${a.id}')">🔗 Copy template link<small>For your plans, opens a fresh draft</small></button>` : '',
            st === 'library' ? `<button class="cc-menu-item" onclick="ccCloseMenus(); setAssignmentStatus('${a.id}','draft')">📝 Move back to Drafts</button>` : '',
            `<button class="cc-menu-item" onclick="ccCloseMenus(); copyAssignment('${a.id}')">📋 Make a copy<small>New draft with same audio &amp; questions</small></button>`,
            `<div class="cc-menu-sep"></div>`,
            `<button class="cc-menu-item cc-danger" onclick="ccCloseMenus(); deleteAssignment('${a.id}')">🗑️ Delete…</button>`
        ].join('');

        return `
        <tr>
            <td>
                <span style="font-size: 0.8rem; background: #eee; padding: 2px 6px; border-radius: 4px;">📁 ${escapeHTML(a.folder_name || 'General')}</span><br>
                <strong style="font-size: 1.05rem;">${escapeHTML(a.title)}</strong>${statusBadge}<br>
                <span style="font-size: 0.85rem; color: #666;">Created: ${new Date(a.created_at).toLocaleDateString()}</span>
            </td>
            <td>${(() => { let cl = []; try { cl = JSON.parse(a.target_class || '[]'); } catch (e) { cl = a.target_class ? [a.target_class] : []; } if (!Array.isArray(cl)) cl = [cl]; return cl.length ? cl.map(c => `<span style="display:inline-block; background:#e3f2fd; color:#0d47a1; padding:2px 8px; border-radius:12px; font-size:0.8rem; margin:2px;">${escapeHTML(c)}</span>`).join('') : '<span style="color:#999; font-size:0.85rem;">No class yet</span>'; })()}</td>
            <td>
                <div class="cc-actions">
                    <div class="cc-row">
                        ${toggleHtml}
                        <button onclick="viewAssignmentProgress('${a.id}')" class="cc-btn cc-btn-green">📊 Scores</button>
                        <button onclick="editAssignment('${a.id}')" class="cc-btn cc-btn-orange">✏️ Edit</button>
                        <details class="cc-more">
                            <summary class="cc-btn cc-btn-plain" title="More actions">⋯ More</summary>
                            <div class="cc-menu">${menuItems}</div>
                        </details>
                    </div>
                    <div class="cc-row cc-settings" title="Student settings. Changes apply the next time a student opens the assignment.">
                        <label class="cc-mini"><input type="checkbox" ${speedOn ? 'checked' : ''} onchange="toggleAssignmentSetting('${a.id}','allow_speed',this.checked)"><span class="cc-track"></span>Speed control</label>
                        <label class="cc-mini"><input type="checkbox" ${skipOn ? 'checked' : ''} onchange="toggleAssignmentSetting('${a.id}','allow_skip_ahead',this.checked)"><span class="cc-track"></span>Skip ahead</label>
                    </div>
                </div>
            </td>
        </tr>
    `;
    }).join('');
}

// Helper to quickly jump to the Progress tab and select this assignment
window.viewAssignmentProgress = function(assignmentId) {
    window.switchAdminPanel('admin-progress');
    setTimeout(() => {
        const select = document.getElementById('progressAssignmentSelect');
        if (select) {
            select.value = assignmentId;
            // Force the progress data to load for this specific assignment
            select.dispatchEvent(new Event('change')); 
        }
    }, 500);
};

window.deleteAssignment = async function(id) {
    const { count } = await sb.from('classcast_progress').select('*', { count: 'exact', head: true }).eq('assignment_id', id);
    const warn = count ? `\n\n⚠️ ${count} student${count === 1 ? ' has' : 's have'} progress on this assignment. Their answers and scores will be deleted too. This can't be undone.` : "\n\nThis can't be undone.";
    if (!confirm("Delete this assignment?" + warn)) return;
    if (count && prompt('Type DELETE to confirm') !== 'DELETE') return;
    const { error } = await sb.from('classcast_assignments').delete().eq('id', id);
    if (error) alert("Could not delete: " + error.message);
    loadTeacherAssignments();
};

window.toggleAssignmentStatus = async function(assignmentId, isOpen) {
    const is_manually_closed = !isOpen;
    const { error } = await sb.from('classcast_assignments').update({ is_manually_closed }).eq('id', assignmentId);
    if (error) {
        alert('Failed to update');
        loadTeacherAssignments();
    } else {
        const row = event.target.closest('tr');
        if (row) {
            const label = row.querySelector('.toggle-label');
            if (label) {
                label.textContent = isOpen ? 'Open' : 'Closed';
                label.style.color = isOpen ? '#4caf50' : '#d32f2f';
            }
        }
    }
};

// ================= TEACHER PANEL 3: CLASSES & ROSTERS =================

window.populateClassCheckboxes = async function() {
    const container = document.getElementById('assignmentTargetsContainer');
    if(!container) return;
    container.innerHTML = '<p style="font-size:0.9rem; color:#666;">Loading classes...</p>';
    
    let query = sb.from('classcast_classes').select('*').order('class_name');
    if (!userPerms.isSuperAdmin) query = query.contains('teacher_emails', `["${userPerms.email}"]`);
    
    const { data: classes } = await query;
    const { data: rosters } = await sb.from('classcast_roster').select('*');
    
    if(!classes || classes.length === 0) { container.innerHTML = '<p style="color:red;">No classes available.</p>'; return; }

    let html = '';
    classes.forEach(cls => {
        const students = (rosters || []).filter(r => r.class_id === cls.id);
        html += `
        <div style="margin-bottom: 10px; border-bottom: 1px solid #ddd; padding-bottom: 5px;">
            <label style="font-weight: bold; cursor: pointer;"><input type="checkbox" class="class-checkbox" value="${cls.class_name}" data-class-id="${cls.id}" onchange="toggleStudentList(${cls.id})"> ${cls.class_name}</label>
            <div id="student-list-${cls.id}" style="display: none; margin-top: 5px; padding-left: 20px;">
                <p style="margin:0 0 5px 0; font-size:0.8rem; font-style:italic;">Select specific students (leave blank for whole class):</p>
                ${students.map(s => `<label style="display:block; font-size:0.85rem;"><input type="checkbox" class="student-checkbox class-${cls.id}-student" value="${s.student_email}"> ${s.student_name || s.student_email}</label>`).join('')}
            </div>
        </div>`;
    });
    container.innerHTML = html;
};

window.toggleStudentList = function(classId) {
    const isChecked = document.querySelector(`.class-checkbox[data-class-id="${classId}"]`).checked;
    document.getElementById(`student-list-${classId}`).style.display = isChecked ? 'block' : 'none';
    if (!isChecked) document.querySelectorAll(`.class-${classId}-student`).forEach(cb => cb.checked = false);
};

window.openClassroomImport = async function() {
    if (!googleProviderToken) return alert("Please Sign Out, sign back in, and ensure you check the box to view Classroom Emails!");
    document.getElementById('classroomImportCard').classList.remove('hidden');
    const statusTxt = document.getElementById('classroomStatus');
    const select = document.getElementById('classroomCourseSelect');
    statusTxt.innerText = "Fetching Google Classrooms...";
    try {
        // Courses are paged too; gather every page
        let allCourses = []; let pageToken = '';
        do {
            const res = await fetch(`https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: { Authorization: `Bearer ${googleProviderToken}` } });
            const page = await res.json();
            if (page.error) throw new Error(page.error.message);
            allCourses = allCourses.concat(page.courses || []);
            pageToken = page.nextPageToken || '';
        } while (pageToken);
        const data = { courses: allCourses };
        select.innerHTML = '<option value="">-- Choose a Google Classroom --</option>';
        if (data.courses && data.courses.length > 0) {
            data.courses.forEach(c => select.innerHTML += `<option value="${c.id}">${c.name} ${c.section ? `(${c.section})` : ''}</option>`);
            statusTxt.innerText = "Select a class to sync its roster.";
        } else statusTxt.innerText = "No active Classrooms found.";
    } catch (err) { statusTxt.innerText = "Error: " + err.message; statusTxt.style.color = "red"; }
};

window.importSelectedClassroom = async function() {
    const courseId = document.getElementById('classroomCourseSelect').value;
    const courseName = document.getElementById('classroomCourseSelect').options[document.getElementById('classroomCourseSelect').selectedIndex].text;
    const statusTxt = document.getElementById('classroomStatus');
    if (!courseId) return alert("Select a course.");
    try {
        statusTxt.innerText = `Syncing roster for ${courseName}...`;
        // Google returns students in pages (30 by default), so keep fetching until there are no more pages
        let students = []; let pageToken = '';
        do {
            const res = await fetch(`https://classroom.googleapis.com/v1/courses/${courseId}/students?pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: { Authorization: `Bearer ${googleProviderToken}` } });
            const data = await res.json();
            if (data.error) throw new Error(data.error.message);
            students = students.concat(data.students || []);
            pageToken = data.nextPageToken || '';
        } while (pageToken);
        if (students.length === 0) return statusTxt.innerText = "No students found.";

        const { data: existingClass } = await sb.from('classcast_classes').select('*').eq('class_name', courseName).single();
        let classRecordId;
        if (existingClass) { classRecordId = existingClass.id; }
        else {
            const { data: newClass } = await sb.from('classcast_classes').insert([{ class_name: courseName, teacher_emails: [userPerms.email] }]).select();
            classRecordId = newClass[0].id;
        }

        const incoming = students.map(s => ({ email: s.profile.emailAddress || '', name: s.profile.name?.fullName || 'Unknown' }));
        const { data: existingRoster } = await sb.from('classcast_roster').select('*').eq('class_id', classRecordId);
        
        const existingEmails = new Set(existingRoster.map(r => r.student_email));
        const incomingEmails = new Set(incoming.map(s => s.email));

        const toInsert = incoming.filter(s => !existingEmails.has(s.email)).map(s => ({ class_id: classRecordId, student_email: s.email, student_name: s.name }));
        const toDelete = existingRoster.filter(r => !incomingEmails.has(r.student_email));

        for (let r of toDelete) await sb.from('classcast_roster').delete().eq('id', r.id);
        if (toInsert.length > 0) await sb.from('classcast_roster').insert(toInsert);

        statusTxt.innerText = `Synced! Added ${toInsert.length}, Removed ${toDelete.length}.`; statusTxt.style.color = "green";
        setTimeout(() => { document.getElementById('classroomImportCard').classList.add('hidden'); loadManageClasses(); }, 2000);
    } catch (err) { statusTxt.innerText = err.message; statusTxt.style.color = "red"; }
};

window.importFromCSV = async function() {
    const file = document.getElementById('csvFileInput').files[0];
    const statusTxt = document.getElementById('csvImportStatus');
    if (!file) return statusTxt.innerText = "Select CSV.";
    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const rows = e.target.result.split('\n').map(r => r.trim()).filter(r => r.length > 0);
            const splitCSV = (str) => { let res=[], cur='', inQ=false; for(let c of str){ if(c==='"')inQ=!inQ; else if(c===',' && !inQ){ res.push(cur.trim().replace(/^"|"$/g,'')); cur=''; } else cur+=c; } res.push(cur.trim().replace(/^"|"$/g,'')); return res; };
            const headers = splitCSV(rows[0]).map(h => h.toLowerCase());
            let nameIdx = headers.findIndex(h => h.includes('name')); let emailIdx = headers.findIndex(h => h.includes('email')); let classIdx = headers.findIndex(h => h.includes('class') || h.includes('period'));
            if (emailIdx === -1 || classIdx === -1) throw new Error("Requires 'Email' and 'Class' columns.");

            let parsed = [];
            for (let i = 1; i < rows.length; i++) {
                const cols = splitCSV(rows[i]);
                if (cols[emailIdx] && cols[classIdx]) parsed.push({ name: nameIdx!==-1?cols[nameIdx]:'', email: cols[emailIdx], className: cols[classIdx] });
            }

            const uniqueClasses = [...new Set(parsed.map(d => d.className))];
            const { data: existingClasses } = await sb.from('classcast_classes').select('*');
            let classMap = {}; existingClasses.forEach(c => classMap[c.class_name] = c.id);

            for (const cName of uniqueClasses) {
                if (!classMap[cName]) {
                    const { data: newClass } = await sb.from('classcast_classes').insert([{ class_name: cName, teacher_emails: [userPerms.email] }]).select();
                    classMap[cName] = newClass[0].id;
                }
            }

            statusTxt.innerText = "Merging roster data safely...";
            let addedCount = 0;
            for (const cName of uniqueClasses) {
                const cid = classMap[cName];
                const studentsInClass = parsed.filter(p => p.className === cName);
                const { data: existRost } = await sb.from('classcast_roster').select('student_email').eq('class_id', cid);
                const existSet = new Set(existRost.map(r => r.student_email));
                
                const inserts = [];
                studentsInClass.forEach(s => {
                    if (!existSet.has(s.email)) { inserts.push({ class_id: cid, student_email: s.email, student_name: s.name || s.email.split('@')[0] }); existSet.add(s.email); }
                });
                if (inserts.length > 0) { await sb.from('classcast_roster').insert(inserts); addedCount += inserts.length; }
            }
            statusTxt.innerText = `Success! Added ${addedCount} new students.`; statusTxt.style.color = "green";
            setTimeout(() => { document.getElementById('csvFileInput').value=''; statusTxt.innerText=''; loadManageClasses(); }, 3000);
        } catch (err) { statusTxt.innerText = err.message; statusTxt.style.color = "red"; }
    };
    reader.readAsText(file);
};

async function loadManageClasses() {
    // Use the correct ID from the HTML
    const list = document.getElementById('classesListContainer');
    if (!list) return;
    list.innerHTML = '<p>Loading classes...</p>';
    
    // Fetch classes - use contains for JSONB array
    let query = sb.from('classcast_classes').select('*').order('created_at', { ascending: false });
    
    if (!userPerms.isSuperAdmin) {
        query = query.contains('teacher_emails', `["${userPerms.email}"]`);
    }
    
    const { data, error } = await query;
        
    if (error) { 
        list.innerHTML = `<p style="color:red;">Error loading classes: ${error.message}</p>`; 
        return; 
    }
    
    // Populate Class Filter in Assignments Tab
    const classFilter = document.getElementById('filterClassSelect');
    if (classFilter && classFilter.options.length <= 1) {
        classFilter.innerHTML = '<option value="ALL">All Classes</option>' + 
            data.map(c => `<option value="${c.id}">${escapeHTML(c.class_name)}</option>`).join('');
    }

    const activeClasses = data.filter(c => !c.is_archived);
    const archivedClasses = data.filter(c => c.is_archived);
    
    let html = `<h3>Active Classes</h3>`;
    if (activeClasses.length === 0) {
        html += `<p>No active classes. Create one above!</p>`;
    } else {
        for (const c of activeClasses) {
            html += await renderClassRowWithRoster(c, false);
        }
    }

    if (archivedClasses.length > 0) {
        html += `<h3 style="margin-top: 30px; color: #666;">Archived Classes</h3>`;
        for (const c of archivedClasses) {
            html += await renderClassRowWithRoster(c, true);
        }
    }
    
    list.innerHTML = html;
}

async function renderClassRowWithRoster(c, isArchived) {
    // Get roster for this class
    const { data: roster } = await sb.from('classcast_roster')
        .select('*')
        .eq('class_id', c.id)
        .order('student_name', { ascending: true });
    
    const studentCount = roster ? roster.length : 0;
    
    // Get co-teachers
    const teacherEmails = Array.isArray(c.teacher_emails) ? c.teacher_emails : [c.teacher_emails];
    const coTeacherCount = teacherEmails.length;
    
    const archiveBtn = isArchived 
        ? `<button onclick="toggleArchiveClass('${c.id}', false)" class="action-btn" style="background: #666; font-size: 0.85rem; padding: 6px 12px;">Unarchive</button>`
        : `<button onclick="toggleArchiveClass('${c.id}', true)" class="action-btn" style="background: #f57c00; font-size: 0.85rem; padding: 6px 12px;">Archive</button>`;
    
    // Build co-teacher display
    let coTeacherHtml = '<div style="margin: 10px 0;">';
    coTeacherHtml += '<strong style="font-size: 0.9rem; color: #555;">Co-Teachers:</strong> ';
    if (coTeacherCount === 0) {
        coTeacherHtml += '<span style="font-style: italic; color: #999;">None</span>';
    } else {
        coTeacherHtml += teacherEmails.map(email => {
            const canRemove = coTeacherCount > 1; // Can't remove if only one teacher
            return `<span style="display: inline-flex; align-items: center; gap: 5px; background: #e3f2fd; color: #0079D3; padding: 4px 10px; border-radius: 12px; margin-right: 5px; font-size: 0.85rem;">
                ${escapeHTML(email)}
                ${canRemove ? `<button onclick="removeCoTeacher('${c.id}', '${email}')" style="background: none; border: none; color: #d32f2f; cursor: pointer; padding: 0; margin: 0; font-size: 1rem; line-height: 1;">×</button>` : ''}
            </span>`;
        }).join('');
    }
    coTeacherHtml += '</div>';
    
    // Build roster HTML
    let rosterHtml = '';
    if (studentCount === 0) {
        rosterHtml = '<p style="font-style: italic; color: #999; margin: 10px 0;">No students yet. Add students below.</p>';
    } else {
        rosterHtml = '<ul style="list-style: none; padding: 0; margin: 10px 0; max-height: 300px; overflow-y: auto;">';
        roster.forEach(s => {
            rosterHtml += `
                <li style="display: flex; justify-content: space-between; align-items: center; padding: 8px; background: #f9f9f9; margin-bottom: 5px; border-radius: 4px;">
                    <div>
                        <strong>${escapeHTML(s.student_name || 'Unnamed')}</strong><br>
                        <span style="font-size: 0.85rem; color: #666;">${escapeHTML(s.student_email)}</span>
                    </div>
                    <button onclick="removeStudent('${s.id}')" class="danger-btn" style="font-size: 0.8rem; padding: 4px 8px;">Remove</button>
                </li>
            `;
        });
        rosterHtml += '</ul>';
    }
    
    return `
        <div class="card" style="${isArchived ? 'opacity: 0.7; background: #f9f9f9;' : ''}">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                <div>
                    <h3 style="margin: 0; color: #0079D3;">${escapeHTML(c.class_name)}</h3>
                    <p style="font-size: 0.85rem; color: #666; margin: 5px 0 0 0;">${studentCount} student${studentCount !== 1 ? 's' : ''} • ${coTeacherCount} teacher${coTeacherCount !== 1 ? 's' : ''}</p>
                </div>
                <div style="display: flex; gap: 10px;">
                    ${archiveBtn}
                    <button onclick="deleteClass('${c.id}')" class="danger-btn" style="font-size: 0.85rem; padding: 6px 12px;">Delete Class</button>
                </div>
            </div>
            
            ${coTeacherHtml}
            
            ${!isArchived ? `
            <div style="background: #f5f5f5; padding: 10px; border-radius: 4px; margin: 10px 0;">
                <strong style="font-size: 0.9rem; color: #555;">Add Co-Teacher:</strong>
                <div style="display: flex; gap: 10px; margin-top: 8px;">
                    <input type="email" id="addCoTeacher_${c.id}" placeholder="teacher@email.com" style="flex: 1; margin: 0; padding: 8px;">
                    <button onclick="addCoTeacher('${c.id}')" class="action-btn" style="padding: 8px 15px; white-space: nowrap; background: #0079D3;">+ Add Teacher</button>
                </div>
            </div>
            ` : ''}
            
            ${rosterHtml}
            
            ${!isArchived ? `
            <div style="border-top: 1px solid #eee; padding-top: 15px; margin-top: 15px;">
                <h4 style="margin: 0 0 10px 0; font-size: 0.95rem;">Add Student</h4>
                <div style="display: flex; gap: 10px;">
                    <input type="text" id="addStudentName_${c.id}" placeholder="Student Name" style="flex: 1; margin: 0;">
                    <input type="email" id="addStudentEmail_${c.id}" placeholder="student@email.com" style="flex: 1; margin: 0;">
                    <button onclick="addStudentToClass('${c.id}')" class="action-btn" style="padding: 8px 15px; white-space: nowrap;">+ Add</button>
                </div>
            </div>
            ` : ''}
        </div>
    `;
}

window.toggleArchiveClass = async function(classId, archiveStatus) {
    await sb.from('classcast_classes').update({ is_archived: archiveStatus }).eq('id', classId);
    loadManageClasses();
};

window.createNewClass = async function() {
    const name = document.getElementById('newClassName').value;
    if(!name) return;
    await sb.from('classcast_classes').insert([{ class_name: name, teacher_emails: [userPerms.email] }]);
    document.getElementById('newClassName').value = ''; loadManageClasses();
};
window.deleteClass = async function(id) { if(confirm("Delete class?")) { await sb.from('classcast_classes').delete().eq('id', id); loadManageClasses(); } };
window.addStudentToClass = async function(classId) {
    const n = document.getElementById(`addStudentName_${classId}`).value; const e = document.getElementById(`addStudentEmail_${classId}`).value;
    if(!e) return alert('Email is required'); 
    await sb.from('classcast_roster').insert([{ class_id: classId, student_name: n, student_email: e }]);
    document.getElementById(`addStudentName_${classId}`).value = '';
    document.getElementById(`addStudentEmail_${classId}`).value = '';
    loadManageClasses();
};

window.removeStudent = async function(id) { 
    if (!confirm('Remove this student from the class?')) return;
    await sb.from('classcast_roster').delete().eq('id', id); 
    loadManageClasses(); 
};

window.addCoTeacher = async function(classId) {
    const email = document.getElementById(`addCoTeacher_${classId}`).value.trim();
    if (!email) return alert('Please enter a teacher email');
    
    // Validate email format
    if (!email.includes('@')) return alert('Please enter a valid email address');
    
    // Get current class
    const { data: cls } = await sb.from('classcast_classes').select('teacher_emails').eq('id', classId).single();
    if (!cls) return alert('Class not found');
    
    // Get current emails array
    let emails = Array.isArray(cls.teacher_emails) ? cls.teacher_emails : [cls.teacher_emails];
    
    // Check if already exists
    if (emails.includes(email)) {
        return alert('This teacher is already a co-teacher for this class');
    }
    
    // Add new email
    emails.push(email);
    
    // Update class
    await sb.from('classcast_classes').update({ teacher_emails: emails }).eq('id', classId);
    
    // Clear input and reload
    document.getElementById(`addCoTeacher_${classId}`).value = '';
    loadManageClasses();
};

window.removeCoTeacher = async function(classId, emailToRemove) {
    if (!confirm(`Remove ${emailToRemove} as co-teacher?`)) return;
    
    // Get current class
    const { data: cls } = await sb.from('classcast_classes').select('teacher_emails').eq('id', classId).single();
    if (!cls) return;
    
    // Get current emails array
    let emails = Array.isArray(cls.teacher_emails) ? cls.teacher_emails : [cls.teacher_emails];
    
    // Remove the email
    emails = emails.filter(e => e !== emailToRemove);
    
    // Prevent removing last teacher
    if (emails.length === 0) {
        return alert('Cannot remove the last teacher! At least one teacher must be assigned to the class.');
    }
    
    // Update class
    await sb.from('classcast_classes').update({ teacher_emails: emails }).eq('id', classId);
    
    loadManageClasses();
};

window.addCoTeacherPrompt = async function(classId) {
    const email = prompt("Enter the Google Email of the Co-Teacher you want to add to this class:");
    if (!email) return;
    const { data: cls } = await sb.from('classcast_classes').select('teacher_emails').eq('id', classId).single();
    let emails = Array.isArray(cls.teacher_emails) ? cls.teacher_emails : [cls.teacher_emails];
    if (!emails.includes(email)) emails.push(email.toLowerCase());
    await sb.from('classcast_classes').update({ teacher_emails: emails }).eq('id', classId);
    loadManageClasses();
};

async function loadManageFiles() {
    const foldersContainer = document.getElementById('foldersAndFilesContainer');
    const filesTable = document.getElementById('teacherFilesTable');
    
    if (!foldersContainer) return;
    
    foldersContainer.innerHTML = '<p style="text-align:center; color:#666;">Loading folders...</p>';
    
    try {
        // Get all assignments
        const { data: assignments, error: assignError } = await sb.from('classcast_assignments')
            .select('id, title, folder_name, audio_url, created_at')
            .order('folder_name', { ascending: true })
            .order('title', { ascending: true });
        
        if (assignError) {
            foldersContainer.innerHTML = `<p style="color:red;">Error loading assignments: ${assignError.message}</p>`;
            return;
        }
        
        // Group assignments by folder
        const folderMap = {};
        (assignments || []).forEach(a => {
            const folder = a.folder_name || 'General';
            if (!folderMap[folder]) folderMap[folder] = [];
            folderMap[folder].push(a);
        });
        
        const folders = Object.keys(folderMap).sort();
        
        if (folders.length === 0) {
            foldersContainer.innerHTML = '<p style="text-align:center; color:#666; font-style:italic;">No assignments yet. Create an assignment to see it here.</p>';
            return;
        }
        
        // Build folder view
        let html = '';
        folders.forEach(folderName => {
            const folderAssignments = folderMap[folderName];
            const assignmentCount = folderAssignments.length;
            const isGeneral = folderName === 'General';
            
            html += `
                <div class="card" style="margin-bottom: 15px; border-left: 4px solid #ff9800;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                        <div>
                            <h3 style="margin: 0; color: #ff9800; display: flex; align-items: center; gap: 8px;">
                                <span>📁</span> ${escapeHTML(folderName)}
                            </h3>
                            <p style="font-size: 0.85rem; color: #666; margin: 5px 0 0 0;">
                                ${assignmentCount} assignment${assignmentCount !== 1 ? 's' : ''}
                            </p>
                        </div>
                        <div style="display: flex; gap: 8px;">
                            ${!isGeneral ? `
                                <button onclick="renameFolder('${escapeHTML(folderName).replace(/'/g, "\\'")}', true)" class="action-btn" style="padding: 6px 12px; font-size: 0.85rem; background: #0079D3;">Rename</button>
                                <button onclick="deleteFolder('${escapeHTML(folderName).replace(/'/g, "\\'")}', true)" class="danger-btn" style="padding: 6px 12px; font-size: 0.85rem;">Delete Folder</button>
                            ` : '<span style="font-size: 0.85rem; color: #999; font-style: italic;">Default folder</span>'}
                        </div>
                    </div>
                    
                    <table style="width: 100%; font-size: 0.9rem;">
                        <thead>
                            <tr style="background: #f5f5f5;">
                                <th style="text-align: left; padding: 8px;">Assignment Title</th>
                                <th style="text-align: left; padding: 8px;">Audio File</th>
                                <th style="text-align: center; padding: 8px; width: 100px;">Created</th>
                                <th style="text-align: center; padding: 8px; width: 150px;">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${folderAssignments.map(a => {
                                const audioFileName = a.audio_url ? extractFileName(a.audio_url) : 'No audio';
                                const createdDate = a.created_at ? new Date(a.created_at).toLocaleDateString() : 'Unknown';
                                return `
                                    <tr style="border-bottom: 1px solid #eee;">
                                        <td style="padding: 10px;">
                                            <strong>${escapeHTML(a.title)}</strong>
                                        </td>
                                        <td style="padding: 10px; font-family: monospace; font-size: 0.85rem; color: #666;">
                                            ${audioFileName}
                                        </td>
                                        <td style="padding: 10px; text-align: center; font-size: 0.85rem; color: #666;">
                                            ${createdDate}
                                        </td>
                                        <td style="padding: 10px; text-align: center;">
                                            <button onclick="editAssignment(${a.id})" class="action-btn" style="padding: 4px 10px; font-size: 0.8rem; background: #555; margin-right: 5px;">Edit</button>
                                            <button onclick="deleteAssignment(${a.id})" class="danger-btn" style="padding: 4px 10px; font-size: 0.8rem;">Delete</button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        });
        
        foldersContainer.innerHTML = html;
        
        // Also load the raw audio files in storage
        loadStorageFiles();
        
    } catch (error) {
        console.error('Error loading folders:', error);
        foldersContainer.innerHTML = `<p style="color:red;">Error: ${error.message}</p>`;
    }
}

// Helper to extract filename from URL
function extractFileName(url) {
    if (!url) return 'No audio';
    try {
        // Handle Dropbox URLs
        if (url.includes('dropbox')) {
            const parts = url.split('/');
            return decodeURIComponent(parts[parts.length - 1].split('?')[0]);
        }
        // Handle regular URLs
        const parts = url.split('/');
        return decodeURIComponent(parts[parts.length - 1]);
    } catch (e) {
        return 'Unknown file';
    }
}

// Load raw storage files
async function loadStorageFiles() {
    const tbody = document.getElementById('teacherFilesTable');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Loading...</td></tr>';
    
    const { data, error } = await sb.storage.from('audio_files').list();
    if (error) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:red;">Error: ${error.message}</td></tr>`;
        return;
    }
    
    const valid = (data || []).filter(f => f.name !== '.emptyFolderPlaceholder');
    
    if (valid.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#666; font-style:italic;">No files in storage.</td></tr>';
        return;
    }
    
    tbody.innerHTML = valid.map(f => {
        const sizeMB = (f.metadata?.size / 1024 / 1024).toFixed(2);
        const uploadedDate = f.created_at ? new Date(f.created_at).toLocaleDateString() : 'Unknown';
        return `
            <tr>
                <td style="word-break: break-all; max-width: 300px;">${escapeHTML(f.name)}</td>
                <td>${sizeMB} MB</td>
                <td>${uploadedDate}</td>
                <td style="text-align: center;">
                    <button class="danger-btn" onclick="deleteStorageFile('${escapeHTML(f.name).replace(/'/g, "\\'")}')">Delete</button>
                </td>
            </tr>
        `;
    }).join('');
}

window.deleteStorageFile = async function(fileName) {
    if (!confirm(`Delete "${fileName}" from storage?\n\nWarning: Any assignments using this file will break!`)) return;
    
    const { error } = await sb.storage.from('audio_files').remove([fileName]);
    if (error) {
        alert('Error deleting file: ' + error.message);
    } else {
        alert('File deleted successfully!');
        loadStorageFiles();
    }
};

// Keep old deleteFile for backwards compatibility
window.deleteFile = window.deleteStorageFile;

// ================= SUPER ADMIN PANEL =================
window.loadSuperAdminTeachers = async function() {
    if (!userPerms.isSuperAdmin) return;
    
    // Load both the simple teacher list AND the stats table
    await loadAuthorizedTeachersList();
    await loadTeacherStats();
};

// Load the simple "Authorized Teacher Email" table
async function loadAuthorizedTeachersList() {
    const tbody = document.querySelector('#superAdminTeachersTable');
    if (!tbody) {
        console.error('superAdminTeachersTable not found');
        return;
    }
    
    tbody.innerHTML = '<tr><td colspan="2" style="text-align:center;">Loading...</td></tr>';
    
    try {
        const { data: teachers, error } = await sb.from('classcast_teachers').select('email, role').order('email', { ascending: true });
        
        if (error) {
            tbody.innerHTML = `<tr><td colspan="2" style="color:red; text-align:center;">Error: ${error.message}</td></tr>`;
            return;
        }
        
        if (!teachers || teachers.length === 0) {
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center; color:#666; font-style:italic;">No teachers added yet.</td></tr>';
            return;
        }
        
        let html = '';
        teachers.forEach(t => {
            const roleLabel = t.role === 'super_admin' 
                ? '<span style="background: #d32f2f; color: white; padding: 2px 8px; border-radius: 12px; font-size: 0.75rem; margin-left: 8px;">SUPER ADMIN</span>'
                : '';
            
            html += `
                <tr>
                    <td><strong>${escapeHTML(t.email)}</strong>${roleLabel}</td>
                    <td style="text-align: center;">
                        ${t.role === 'super_admin' && t.email === userPerms.email 
                            ? '<span style="font-size: 0.85rem; color: #999; font-style: italic;">You</span>'
                            : `<button class="danger-btn" onclick="removeTeacher('${escapeHTML(t.email)}')" style="padding: 4px 10px; font-size: 0.85rem;">Remove</button>`
                        }
                    </td>
                </tr>
            `;
        });
        
        tbody.innerHTML = html;
        
    } catch (error) {
        console.error('Error loading teachers:', error);
        tbody.innerHTML = `<tr><td colspan="2" style="color:red; text-align:center;">Error: ${error.message}</td></tr>`;
    }
}

// Load the "Teacher Usage Stats" table
async function loadTeacherStats() {
    const statsBody = document.querySelector('#teacherStatsTable tbody');
    const filesBody = document.querySelector('#superAdminFilesTable tbody');
    
    if (!statsBody) {
        console.error('Teacher stats table not found in HTML');
        return;
    }
    
    statsBody.innerHTML = '<tr><td colspan="4">Loading stats...</td></tr>';
    if (filesBody) filesBody.innerHTML = '<tr><td colspan="5">Loading files...</td></tr>';

    try {
        // 1. TEACHER STATS
        const { data: teachers, error: teacherErr } = await sb.from('classcast_teachers').select('*');
        if (teacherErr) {
            statsBody.innerHTML = `<tr><td colspan="4" style="color:red;">Error loading teachers: ${teacherErr.message}</td></tr>`;
            return;
        }
        
        const { data: classes, error: classErr } = await sb.from('classcast_classes').select('teacher_emails, is_archived');
        if (classErr) {
            statsBody.innerHTML = `<tr><td colspan="4" style="color:red;">Error loading classes: ${classErr.message}</td></tr>`;
            return;
        }
        
        const { data: assignments, error: assignErr } = await sb.from('classcast_assignments').select('teacher_email, created_at');
        if (assignErr) {
            statsBody.innerHTML = `<tr><td colspan="4" style="color:red;">Error loading assignments: ${assignErr.message}</td></tr>`;
            return;
        }

        let statsHtml = '';
        const now = new Date();

        for (const t of teachers) {
            // Count classes where this teacher is in the teacher_emails array
            const tClasses = classes.filter(c => {
                if (c.is_archived) return false;
                const emails = Array.isArray(c.teacher_emails) ? c.teacher_emails : [c.teacher_emails];
                return emails.includes(t.email);
            }).length;
            
            const tAssigns = assignments.filter(a => a.teacher_email === t.email);
            
            let idleText = "Never active";
            if (tAssigns.length > 0) {
                // Find most recent assignment
                const latest = new Date(Math.max(...tAssigns.map(a => new Date(a.created_at))));
                const diffDays = Math.floor((now - latest) / (1000 * 60 * 60 * 24));
                idleText = diffDays === 0 ? "Today" : `${diffDays} days ago`;
            }

            statsHtml += `
                <tr>
                    <td><strong>${escapeHTML(t.email)}</strong></td>
                    <td>${tClasses} active</td>
                    <td>${tAssigns.length} total</td>
                    <td>${idleText}</td>
                </tr>
            `;
        }
        statsBody.innerHTML = statsHtml || '<tr><td colspan="4">No teachers found.</td></tr>';

        // 2. FILE IDLE TIME & WAREHOUSE (if filesBody exists)
        if (!filesBody) return;
        
        const { data: files, error: fileErr } = await sb.storage.from('audio-files').list();
        if (fileErr || !files) {
            filesBody.innerHTML = `<tr><td colspan="5" style="color:red;">Error loading files: ${fileErr?.message || 'Unknown error'}<br>Bucket: audio-files</td></tr>`;
            return;
        }

        let filesHtml = '';
        files.forEach(f => {
            if (f.name === '.emptyFolderPlaceholder') return;
            
            const createdDate = new Date(f.created_at || f.updated_at);
            const diffDays = Math.floor((now - createdDate) / (1000 * 60 * 60 * 24));
            const sizeMb = (f.metadata?.size / (1024 * 1024)).toFixed(2);
            
            filesHtml += `
                <tr>
                    <td style="word-break: break-all; max-width: 250px;">${escapeHTML(f.name)}</td>
                    <td>System/Teacher</td>
                    <td>${sizeMb} MB</td>
                    <td style="${diffDays > 365 ? 'color: red; font-weight: bold;' : ''}">${diffDays} days</td>
                    <td>
                        <button onclick="superAdminDeleteFile('${f.name}')" class="danger-btn">🗑️ Delete</button>
                    </td>
                </tr>
            `;
        });
        filesBody.innerHTML = filesHtml || '<tr><td colspan="5">No files found in storage.</td></tr>';
        
    } catch (error) {
        console.error('Super admin loading error:', error);
        tbody.innerHTML = `<tr><td colspan="4" style="color:red;">Unexpected error: ${error.message}</td></tr>`;
    }
};

window.superAdminDeleteFile = async function(fileName) {
    if(!confirm(`Are you sure you want to permanently delete ${fileName}? This will break any assignments using it.`)) return;
    
    const { error } = await sb.storage.from('classcast_audio').remove([fileName]);
    if (error) alert("Error deleting: " + error.message);
    else loadSuperAdminTeachers(); // Refresh the tables
};



window.addAuthorizedTeacher = async function() {
    const email = document.getElementById('newTeacherEmail').value.trim().toLowerCase();
    if (!email) return alert('Please enter an email address');
    
    if (!email.includes('@')) return alert('Please enter a valid email address');
    
    const { error } = await sb.from('classcast_teachers').insert([{ email: email, role: 'teacher' }]);
    
    if (error) {
        if (error.code === '23505') { // Duplicate key error
            alert('This teacher email is already authorized');
        } else {
            alert('Error adding teacher: ' + error.message);
        }
        return;
    }
    
    document.getElementById('newTeacherEmail').value = '';
    loadSuperAdminTeachers();
};

window.removeTeacher = async function(email) {
    if (email === userPerms.email) {
        return alert('You cannot remove yourself!');
    }
    
    if (!confirm(`Revoke dashboard access for ${email}?\n\nThey will no longer be able to log in as a teacher.`)) return;
    
    const { error } = await sb.from('classcast_teachers').delete().eq('email', email);
    
    if (error) {
        alert('Error removing teacher: ' + error.message);
    } else {
        alert(`Access revoked for ${email}`);
        loadSuperAdminTeachers();
    }
};


// ================= STUDENT PORTAL =================

async function getStudentClassNames() {
    const safeEmail = currentUser?.email || ''; if (!safeEmail) return [];
    const { data: rData } = await sb.from('classcast_roster').select('class_id').eq('student_email', safeEmail);
    if (!rData || rData.length === 0) return [];
    const cIds = rData.map(r => r.class_id);
    const { data: cData } = await sb.from('classcast_classes').select('class_name').in('id', cIds);
    return cData ? cData.map(c => c.class_name) : [];
}

async function loadStudentClasses() {
    const classNames = await getStudentClassNames();
    const select = document.getElementById('studentClassFilter');
    if (!select) return;
    select.innerHTML = '<option value="all">My Assignments (All Classes)</option>';
    classNames.forEach(name => select.innerHTML += `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`);
    showStudentDashboard();
}

window.showStudentDashboard = function() {
    const player = document.getElementById('audioPlayer');
    if (player && !player.paused) { player.pause(); logProgress(Math.floor(player.currentTime), 'in_progress'); }
    document.getElementById('activeAssignmentCard').classList.add('hidden');
    document.getElementById('studentDashboard').classList.remove('hidden');
    loadStudentAssignments();
};

window.loadStudentAssignments = async function() {
    const selectedValue = document.getElementById('studentClassFilter').value || 'all'; 
    const dash = document.getElementById('studentDashboard');
    document.getElementById('activeAssignmentCard').classList.add('hidden'); dash.classList.remove('hidden');

    const names = await getStudentClassNames();
    if (names.length === 0) return dash.innerHTML = '<h2 style="margin-top:0;">My Dashboard</h2><p>You are not currently enrolled in any classes.</p>';

    dash.innerHTML = '<h2 style="margin-top:0;">My Dashboard</h2><p>Loading your assignments...</p>';
    const { data: assignments } = await sb.from('classcast_assignments').select('*').order('created_at', { ascending: false });
    const { data: progressData } = await sb.from('classcast_progress').select('*').eq('student_email', currentUser?.email || '');
    window._studentProgressCache = progressData || [];
    window._studentAssignCache = assignments || [];

    let assigned='', inProg='', comp='';

    if(assignments) {
        assignments.forEach(d => {
            let isTarget = false; let aClasses = [];
            try { aClasses = JSON.parse(d.target_class || '[]'); } catch (e) { aClasses = [d.target_class]; }
            if (selectedValue === 'all') isTarget = aClasses.some(c => names.includes(c));
            else isTarget = aClasses.includes(selectedValue);

            try {
                const ts = JSON.parse(d.target_students || '[]');
                if (ts.length > 0 && currentUser && !ts.includes(currentUser.email)) isTarget = false; 
            } catch (e) {}

            if ((d.status || 'published') !== 'published') isTarget = false;

            if (isTarget) {
                // FEATURE 4: Check if assignment is available
                const now = new Date();
                const openDate = d.open_date ? new Date(d.open_date) : null;
                const closeDate = d.close_date ? new Date(d.close_date) : null;
                const isClosed = d.is_manually_closed || (closeDate && now > closeDate);
                const isScheduled = openDate && now < openDate;
                
                // Skip closed or scheduled assignments
                if (isClosed || isScheduled) return;
                
                const prog = progressData ? progressData.find(p => p.assignment_id === d.id) : null;
                let btnText = 'Start Listening'; let btnColor = 'var(--primary)';
                if (prog && prog.status === 'completed') { btnText = 'Review'; btnColor = 'var(--success)'; }
                else if (prog) { btnText = 'Continue'; btnColor = '#f4b400'; }

                let badge = selectedValue === 'all' ? `<span style="background:#eee; color:#555; padding:2px 6px; border-radius:4px; font-size:0.75rem; margin-right:10px;">${aClasses.filter(c=>names.includes(c)).join(', ')}</span>` : '';
                const card = `<div style="border: 1px solid #dee2e6; padding: 15px; border-radius: 6px; margin-bottom: 10px; display:flex; justify-content:space-between; align-items:center; background: #fff;">
                                <div>${badge} <strong style="font-size: 1.1rem; color: #333;">${d.title}</strong></div>
                                <div style="display:flex; gap:8px;">
                                    ${prog && hasReleasedFeedback(prog) ? `<button class="action-btn" style="background:#6a1b9a;" onclick="showStudentFeedback(${d.id})">💬 Feedback</button>` : ''}
                                    <button class="action-btn" style="background: ${btnColor}; ${btnColor==='#f4b400'?'color: #000;':''}" onclick="startAssignment(${d.id})">${btnText}</button>
                                </div>
                              </div>`;

                if (!prog) assigned += card; else if (prog.status === 'in_progress') inProg += card; else comp += card;
            }
        });
    }

    dash.innerHTML = `<h2 style="margin-top:0;">${selectedValue === 'all' ? "My Assignments (All Classes)" : `Assignments: ${escapeHTML(selectedValue)}`}</h2>
                      <h3 style="color:#444; border-bottom:2px solid #eee; margin-top:20px;">🔴 Not Started</h3> ${assigned || '<p style="color:#888;">No new assignments.</p>'}
                      <h3 style="color:#f4b400; border-bottom:2px solid #eee; margin-top:25px;">🟡 In Progress</h3> ${inProg || '<p style="color:#888;">No assignments in progress.</p>'}
                      <h3 style="color:var(--success); border-bottom:2px solid #eee; margin-top:25px;">🟢 Completed</h3> ${comp || '<p style="color:#888;">No completed assignments yet.</p>'}`;
};

window.startAssignment = async function(assignId) {
    if(!assignId) return;
    currentAssignmentId = assignId; 
    answeredCheckpoints = []; 
    sessionStartTime = null; 
    maxReachedTime = 0; 
    rewindCount = 0; 
    assignmentCompleted = false;
    resumeFromSecond = 0;
    studentSessionAnswers = {}; 
    currentActiveQuestionId = null; 
    previousTotalTime = 0; 
    lastSkipTime = -999; // Reset skip tracking
    
    document.getElementById('studentDashboard').classList.add('hidden'); 
    document.getElementById('activeAssignmentCard').classList.remove('hidden');
    document.getElementById('subsparkLinkContainer').classList.add('hidden');
    document.getElementById('studentLinksDisplayArea').classList.add('hidden');

    const { data: assignData } = await sb.from('classcast_assignments').select('*').eq('id', assignId).single();
    const { data: qData } = await sb.from('classcast_questions').select('*').eq('assignment_id', assignId);
    
    const safeUserEmail = currentUser?.email || '';
    if (safeUserEmail) {
        const { data: progData } = await sb.from('classcast_progress').select('*').eq('assignment_id', assignId).eq('student_email', safeUserEmail).single();
        if (progData) {
            maxReachedTime = progData.furthest_second || 0; 
            rewindCount = progData.rewind_count || 0; 
            assignmentCompleted = progData.status === 'completed';
            // Pick up a few seconds before where they stopped (finished students start over to review)
            resumeFromSecond = assignmentCompleted ? 0 : Math.max(0, maxReachedTime - 5);
            previousTotalTime = progData.total_session_seconds || 0; 
            
            // Parse student_answers if it's a JSON string
            let parsedAnswers = progData.student_answers || {};
            if (typeof parsedAnswers === 'string') {
                try {
                    parsedAnswers = JSON.parse(parsedAnswers);
                } catch (e) {
                    console.error('Failed to parse student_answers:', e);
                    parsedAnswers = {};
                }
            }
            studentSessionAnswers = parsedAnswers;
            
            // Mark questions as answered
            if (qData) {
                qData.forEach(q => { 
                    if (studentSessionAnswers[q.id]) {
                        answeredCheckpoints.push(q.id);
                    }
                });
            }
        }
    }

    if(!assignData) return; 
    
    // FEATURE 4: Check if assignment is available
    const now = new Date();
    const openDate = assignData.open_date ? new Date(assignData.open_date) : null;
    const closeDate = assignData.close_date ? new Date(assignData.close_date) : null;
    const isClosed = assignData.is_manually_closed || (closeDate && now > closeDate);
    const isScheduled = openDate && now < openDate;
    
    if (isClosed) {
        alert('This assignment is closed and no longer available.');
        showStudentDashboard();
        return;
    }
    
    if (isScheduled) {
        const openStr = openDate.toLocaleString();
        alert(`This assignment is not yet available. It opens on ${openStr}`);
        showStudentDashboard();
        return;
    }
    
    // FIXED: Store assignment globally so skip zones work during playback
    window.currentAssignment = assignData;
    
    activeQuestions = qData || [];
    
    document.getElementById('activeAssignmentTitle').innerText = assignData.title;
    document.getElementById('transcriptText').innerText = assignData.transcript || "No transcript provided.";
    
    const audioPlayer = document.getElementById('audioPlayer');
    document.getElementById('audioSource').src = assignData.audio_url; 
    
    if (assignData.allow_speed === false) { document.getElementById('speedToggleBtn').classList.add('hidden'); audioPlayer.playbackRate = 1.0; } 
    else { document.getElementById('speedToggleBtn').classList.remove('hidden'); currentSpeedIndex = 0; document.getElementById('speedToggleBtn').innerText = '1x'; audioPlayer.playbackRate = 1.0; }
    
    document.getElementById('audioScrubber').value = 0; document.getElementById('currentTimeDisplay').innerText = "0:00";
    document.getElementById('playPauseBtn').innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;
    
    audioPlayer.load();

    // HIDES OR ATTACHES THE SPARK LINK FOR THE MODAL POPUP LATER
    const sparkLinkEl = document.getElementById('activeSubsparkLink');
    if(sparkLinkEl) {
        sparkLinkEl.href = assignData.subspark_url || '#';
    }

    // SHOW ADDITIONAL LINKS TO STUDENT
    let links = [];
    try { links = JSON.parse(assignData.additional_links || '[]'); } catch(e) {}
    if (links.length > 0) {
        const linksCont = document.getElementById('studentLinksContainer');
        linksCont.innerHTML = links.map(l => `<a href="${escapeHTML(l.url)}" target="_blank" class="action-btn" style="background: white; color: var(--primary); border: 2px solid var(--primary); text-decoration: none;">📄 ${escapeHTML(l.title)}</a>`).join('');
        document.getElementById('studentLinksDisplayArea').classList.remove('hidden');
    }

    let previewHtml = '';
    activeQuestions.sort((a,b) => a.trigger_second - b.trigger_second).forEach((q, index) => {
        let t = q.question_type === 'mc' ? '[Multiple Choice]' : q.question_type === 'tf' ? '[True/False]' : q.question_type === 'match' ? '[Matching]' : '[Open-Ended]';
        previewHtml += `<div style="margin-bottom: 12px; border-bottom: 1px dashed #ccc; padding-bottom: 8px;"><strong>Q${index + 1}:</strong> ${q.question_text} <span style="color:#888; font-size: 0.8rem;">${t}</span></div>`;
    });
    document.getElementById('questionPreviewList').innerHTML = previewHtml || '<em>No interactive questions for this assignment.</em>';
};

function handleAudioTimeUpdate() {
    if(!currentAssignmentId) return; 
    const player = document.getElementById('audioPlayer');
    const currentTime = player.currentTime;

    // --- SKIP ZONES CHECK (FIXED - NO INFINITE LOOPS) ---
    if (window.currentAssignment && window.currentAssignment.skip_zones) {
        let zones = window.currentAssignment.skip_zones;
        
        // Handle if stored as string
        if (typeof zones === 'string') {
            try {
                zones = JSON.parse(zones);
            } catch(e) {
                console.error('Failed to parse skip zones:', e);
                zones = [];
            }
        }
        
        // Check each zone
        if (Array.isArray(zones)) {
            for (let zone of zones) {
                // Check if we're inside a skip zone AND haven't just skipped this zone
                // Jumping to zone.end lands outside the zone, so this can't loop
                if (currentTime >= zone.start && currentTime < zone.end - 0.25) {
                    // A zone that runs to the end of the audio (closing ads) means they're done
                    if (player.duration && isFinite(player.duration) && zone.end >= player.duration - 2) {
                        player.pause();
                        maxReachedTime = Math.max(maxReachedTime, player.duration);
                        if (answeredCheckpoints.length >= activeQuestions.length) handleAudioComplete();
                        return;
                    }
                    player.currentTime = zone.end;
                    lastSkipTime = zone.end;
                    maxReachedTime = Math.max(maxReachedTime, zone.end);
                    return;
                }
            }
        }
    }
    // ----------------------------------------

    // Prevent scrubbing ahead (unless allowed)
    const allowSkipAhead = window.currentAssignment?.allow_skip_ahead === true;
    if (!allowSkipAhead && currentTime > maxReachedTime + 1) {
        player.currentTime = maxReachedTime;
    } else {
        maxReachedTime = Math.max(maxReachedTime, currentTime);
    }
    
    // Update UI
    const scrubber = document.getElementById('audioScrubber'); 
    const timeDisplay = document.getElementById('currentTimeDisplay');
    if(scrubber) scrubber.value = Math.floor(currentTime); 
    if(timeDisplay) timeDisplay.innerText = formatTime(currentTime);

    const passedQuestion = activeQuestions.find(q => player.currentTime >= q.trigger_second && !answeredCheckpoints.includes(q.id));
    if (passedQuestion) {
        if (currentActiveQuestionId !== passedQuestion.id) {
            currentActiveQuestionId = passedQuestion.id; player.pause(); player.currentTime = passedQuestion.trigger_second; 
            
            document.getElementById('questionModal').classList.remove('hidden'); 
            document.getElementById('submitAnswerBtn').style.display = 'block'; // Ensure button is visible for regular questions
            document.getElementById('questionText').innerText = passedQuestion.question_text; 
            document.getElementById('feedback').innerText = "";
            let qType = passedQuestion.question_type || 'open';
            let options = {};
            if (typeof passedQuestion.options === 'object' && passedQuestion.options !== null) options = passedQuestion.options;
            else if (typeof passedQuestion.options === 'string') { try { options = JSON.parse(passedQuestion.options); } catch(e) {} }
            
            let interactiveHtml = '';
            if (qType === 'mc') {
                interactiveHtml = `
                    <div style="display:flex; flex-direction:column; gap:8px;">
                        <label style="cursor:pointer;"><input type="radio" name="student_ans" value="a"> ${escapeHTML(options.a)}</label>
                        <label style="cursor:pointer;"><input type="radio" name="student_ans" value="b"> ${escapeHTML(options.b)}</label>
                        <label style="cursor:pointer;"><input type="radio" name="student_ans" value="c"> ${escapeHTML(options.c)}</label>
                        <label style="cursor:pointer;"><input type="radio" name="student_ans" value="d"> ${escapeHTML(options.d)}</label>
                    </div>`;
            } else if (qType === 'tf') {
                interactiveHtml = `<div style="display:flex; gap:15px;"><label style="cursor:pointer;"><input type="radio" name="student_ans" value="true"> True</label><label style="cursor:pointer;"><input type="radio" name="student_ans" value="false"> False</label></div>`;
            } else if (qType === 'match') {
                let pairs = options.pairs || []; let shuffledMatches = pairs.map(p => p.m).sort(() => Math.random() - 0.5);
                interactiveHtml = pairs.map((p, i) => `<div style="margin-bottom:8px; display:flex; align-items:center; gap: 10px;"><strong style="width: 40%; text-align:right;">${escapeHTML(p.t)} = </strong> <select class="student_match_select" data-index="${i}" style="width: 50%; padding: 4px;"><option value="">-- Select Match --</option>${shuffledMatches.map(m => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('')}</select></div>`).join('');
            } else interactiveHtml = `<textarea id="studentAnswerText" rows="3" style="width:100%; font-family:inherit; padding:8px;" placeholder="Type your answer here..."></textarea>`;
            
            document.getElementById('questionInteractiveArea').innerHTML = interactiveHtml;
            
            document.getElementById('submitAnswerBtn').onclick = () => {
                let studentAns = null; let isCorrect = false; let valid = false;
                if (qType === 'mc' || qType === 'tf') {
                    const checked = document.querySelector('input[name="student_ans"]:checked');
                    if (checked) { 
                        studentAns = checked.value; valid = true; 
                        let correctVal = passedQuestion.correct_answer; if (typeof correctVal === 'string') { try { correctVal = JSON.parse(correctVal); } catch(e) {} }
                        isCorrect = (studentAns === String(correctVal)); 
                    }
                } else if (qType === 'match') {
                    const selects = document.querySelectorAll('.student_match_select'); studentAns = []; let allFilled = true; let allCorrect = true;
                    selects.forEach(s => {
                        if (!s.value) allFilled = false;
                        let idx = s.getAttribute('data-index'); if (s.value !== options.pairs[idx].m) allCorrect = false;
                        studentAns.push(s.value);
                    });
                    if (allFilled) { valid = true; isCorrect = allCorrect; }
                } else {
                    studentAns = document.getElementById('studentAnswerText').value.trim();
                    if (studentAns.length >= 3) { valid = true; isCorrect = null; }
                }

                if(valid) {
                    document.getElementById('questionModal').classList.add('hidden');
                    answeredCheckpoints.push(passedQuestion.id); 
                    studentSessionAnswers[passedQuestion.id] = { answer: studentAns, isCorrect: isCorrect, type: qType };
                    currentActiveQuestionId = null; player.play(); 
                    logProgress(Math.floor(player.currentTime), 'in_progress');
                } else document.getElementById('feedback').innerText = "Please complete the question to continue.";
            };
        } else { if (!player.paused) player.pause(); }
    }
    // Treat the last 2 seconds as finished, in case 'ended' never fires (closing early, skip zone at the end)
    if (!assignmentCompleted && player.duration && isFinite(player.duration) && player.currentTime >= player.duration - 2 && answeredCheckpoints.length >= activeQuestions.length) {
        handleAudioComplete();
        return;
    }
    // Log progress every 10 seconds (once per 10-second mark, not on every tick)
    const progressCheckTime = Math.floor(player.currentTime);
    if (progressCheckTime > 0 && progressCheckTime % 10 === 0 && progressCheckTime !== window._lastLoggedSecond) {
        window._lastLoggedSecond = progressCheckTime;
        logProgress(progressCheckTime, 'in_progress');
    }
}

function handleAudioComplete() {
    if (window._completionShownFor === currentAssignmentId && assignmentCompleted) return; // already handled
    window._completionShownFor = currentAssignmentId;
    assignmentCompleted = true;
    logProgress(Math.floor(document.getElementById('audioPlayer').currentTime), 'completed');
    
    // THE NEW SPARK END-OF-AUDIO POPUP!
    const sparkUrl = document.getElementById('activeSubsparkLink').getAttribute('href');
    const modal = document.getElementById('questionModal');
    
    document.getElementById('submitAnswerBtn').style.display = 'none'; // Hide submit button so they don't get confused
    document.getElementById('feedback').innerText = "";
    
    if (sparkUrl && sparkUrl !== '#') {
        document.getElementById('questionText').innerHTML = "🎉 Assignment Complete!";
        document.getElementById('questionInteractiveArea').innerHTML = `
            <div style="text-align: center; margin: 20px 0; animation: slideDown 0.5s ease-out;">
                <p style="font-size: 1.1rem; color: #555; margin-bottom: 25px;">Great job! You have finished the audio. Head over to the community forum to discuss this episode with your class.</p>
                <a href="${sparkUrl}" target="_blank" class="action-btn" style="background: #FF4500; color: white; text-decoration: none; font-size: 1.2rem; padding: 15px 30px; display: inline-block; border-radius: 8px; font-weight: bold; box-shadow: 0 4px 10px rgba(255,69,0,0.3); transition: transform 0.2s;">
                    ⚡ Join the Discussion on r/Spark
                </a>
            </div>
        `;
        modal.classList.remove('hidden');
    } else {
        document.getElementById('questionText').innerHTML = "🎉 Assignment Complete!";
        document.getElementById('questionInteractiveArea').innerHTML = `
            <div style="text-align: center; margin: 20px 0;">
                <p style="font-size: 1.1rem; color: #555;">You have successfully completed this audio assignment. You can now close this and return to your dashboard.</p>
            </div>
        `;
        modal.classList.remove('hidden');
    }
}

async function logProgress(currentSecond, status) {
    const safeUserEmail = currentUser?.email || ''; if(!safeUserEmail || !currentAssignmentId) return;
    let currentSessionTime = sessionStartTime ? Math.floor((new Date() - sessionStartTime) / 1000) : 0;
    let totalListenSeconds = previousTotalTime + currentSessionTime;

    // Keep any grades/feedback the teacher saved while this student had the assignment open
    try {
        const { data: existing } = await sb.from('classcast_progress').select('student_answers, status, furthest_second').eq('student_email', safeUserEmail).eq('assignment_id', currentAssignmentId).maybeSingle();
        if (existing) { window._savedStatus = existing.status; window._savedFurthest = existing.furthest_second || 0; } else { window._savedStatus = null; window._savedFurthest = 0; }
        let saved = existing ? existing.student_answers : null;
        if (typeof saved === 'string') saved = JSON.parse(saved || '{}');
        if (saved) Object.keys(saved).forEach(qid => {
            const t = saved[qid], mine = studentSessionAnswers[qid];
            if (!t || !mine || String(t.answer) !== String(mine.answer)) return;
            const teacherGraded = typeof t.credit === 'number' || ((mine.isCorrect === null || mine.isCorrect === undefined) && t.isCorrect !== null && t.isCorrect !== undefined);
            if (!teacherGraded) return;
            ['isCorrect', 'credit', 'feedback', 'feedbackReleased', 'gradedBy'].forEach(k => { if (t[k] !== undefined) mine[k] = t[k]; });
        });
    } catch (e) { /* if the check fails, save as before */ }
    
    // Never move a finished student back to "In Progress", and never lower how far they got
    const savedStatus = window._savedStatus || null, savedFurthest = window._savedFurthest || 0;
    if (savedStatus === 'completed') assignmentCompleted = true;
    const finalStatus = (assignmentCompleted || status === 'completed') ? 'completed' : status;
    const furthest = Math.max(currentSecond || 0, Math.floor(maxReachedTime || 0), savedFurthest);

    const { error: saveErr } = await sb.from('classcast_progress').upsert({ 
        student_email: safeUserEmail, 
        assignment_id: currentAssignmentId, 
        furthest_second: furthest, 
        total_session_seconds: totalListenSeconds, 
        status: finalStatus, 
        rewind_count: rewindCount, 
        student_answers: studentSessionAnswers,
        last_updated: new Date().toISOString() 
    }, { onConflict: 'student_email, assignment_id' });
    // If the save failed (network blip, maintenance), retry a completion once a few seconds later
    if (saveErr && finalStatus === 'completed') setTimeout(() => logProgress(currentSecond, 'completed'), 4000);
}


// ================= PHASE 4: FORMATIVE.COM STYLE DASHBOARD & REALTIME =================

window.toggleFullScreenProgress = function() {
    const panel = document.getElementById('admin-progress');
    panel.classList.toggle('fullscreen-mode');
    const btn = document.getElementById('fullScreenBtn');
    if (panel.classList.contains('fullscreen-mode')) {
        btn.innerText = "⛶ Exit Full Screen";
        document.body.style.overflow = "hidden"; 
    } else {
        btn.innerText = "⛶ Full Screen";
        document.body.style.overflow = "auto";
    }
};

window.toggleGradingFilter = function() {
    filterNeedsGrading = !filterNeedsGrading;
    const btn = document.getElementById('filterGradingBtn');
    if (filterNeedsGrading) {
        btn.innerText = "👀 Showing Needs Grading";
        btn.style.background = "#1e8e3e";
        btn.style.color = "white";
    } else {
        btn.innerText = "🔎 Show Needs Grading";
        btn.style.background = "#f4b400";
        btn.style.color = "black";
    }
    renderProgressGrid();
};

async function loadTeacherProgress() {
    const select = document.getElementById('progressAssignmentSelect');
    let { data } = await sb.from('classcast_assignments').select('id, title, target_class').order('created_at', { ascending: false });
    
    if (!userPerms.isSuperAdmin) {
        const { data: myClasses } = await sb.from('classcast_classes').select('class_name').contains('teacher_emails', `["${userPerms.email}"]`);
        const myClassNames = myClasses ? myClasses.map(c => c.class_name) : [];
        data = data.filter(a => {
            try { const targets = JSON.parse(a.target_class || '[]'); return targets.some(c => myClassNames.includes(c)); } catch(e) { return myClassNames.includes(a.target_class); }
        });
    }
    
    select.innerHTML = '<option value="">-- Select an Assignment to View Data --</option>';
    if(data) data.forEach(a => select.innerHTML += `<option value="${a.id}">${a.title}</option>`);
    
    document.getElementById('progressTableHeader').innerHTML = '<tr><th style="padding: 20px; text-align: center; color: #666;">Please select an assignment above.</th></tr>';
    document.getElementById('progressTableBody').innerHTML = '';
}

function setupRealtimeProgress(assignId) {
    if (realtimeSubscription) sb.removeChannel(realtimeSubscription);
    document.getElementById('liveUpdateBadge').classList.remove('hidden');
    
    // Many students save every 10 seconds, so batch refreshes to at most one every 5 seconds
    const scheduleRefresh = () => {
        if (window._progressRefreshTimer) return;
        window._progressRefreshTimer = setTimeout(() => { window._progressRefreshTimer = null; refreshProgressQuietly(assignId); }, 5000);
    };
    realtimeSubscription = sb.channel('progress-updates-' + assignId)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'classcast_progress', filter: `assignment_id=eq.${assignId}` }, scheduleRefresh)
        .subscribe();

    // Backup: also check every 20 seconds, in case live messages are blocked or dropped
    clearInterval(window._progressPollTimer);
    window._progressPollTimer = setInterval(() => {
        const sel = document.getElementById('progressAssignmentSelect');
        const panel = document.getElementById('admin-progress');
        if (!sel || sel.value !== String(assignId)) return clearInterval(window._progressPollTimer);
        if (document.visibilityState !== 'visible' || (panel && panel.offsetParent === null)) return;
        refreshProgressQuietly(assignId);
    }, 20000);
}

async function refreshProgressQuietly(assignId) {
    if (document.getElementById('aiGradeModal')) return; // don't redraw under the AI grading panel
    const wrap = document.getElementById('progressTableBody')?.closest('div');
    const sx = wrap ? wrap.scrollLeft : 0, sy = wrap ? wrap.scrollTop : 0, wy = window.scrollY;
    await loadAssignmentProgress(true);
    if (wrap) { wrap.scrollLeft = sx; wrap.scrollTop = sy; }
    window.scrollTo(0, wy);
    const badge = document.getElementById('liveUpdateBadge');
    if (badge) badge.title = 'Last updated ' + new Date().toLocaleTimeString();
}

window.loadAssignmentProgress = async function(isSilentRefresh = false) {
    const assignId = document.getElementById('progressAssignmentSelect').value;
    if(!assignId) {
        document.getElementById('progressTableHeader').innerHTML = '<tr><th style="padding: 20px; text-align: center; color: #666;">Please select an assignment above.</th></tr>';
        document.getElementById('progressTableBody').innerHTML = '';
        if (realtimeSubscription) { sb.removeChannel(realtimeSubscription); document.getElementById('liveUpdateBadge').classList.add('hidden'); }
        return;
    }

    if (!isSilentRefresh) setupRealtimeProgress(assignId);

    const { data: qData } = await sb.from('classcast_questions').select('*').eq('assignment_id', assignId).order('trigger_second', { ascending: true });
    currentProgressQuestions = qData || [];

    const { data: pData } = await sb.from('classcast_progress').select('*').eq('assignment_id', assignId);
    
    const { data: assignData } = await sb.from('classcast_assignments').select('target_class, transcript').eq('id', assignId).single();
    window.currentAssignTranscript = (assignData && assignData.transcript) || '';
    let targetClassNames = []; try { targetClassNames = JSON.parse(assignData.target_class || '[]'); } catch(e) { targetClassNames = [assignData.target_class]; }
    
    const { data: classRecords } = await sb.from('classcast_classes').select('id, class_name').in('class_name', targetClassNames);
    const cIds = classRecords ? classRecords.map(c => c.id) : [];
    
    // Create map of class ID to class name
    const classIdToName = {};
    if (classRecords) {
        classRecords.forEach(c => { classIdToName[c.id] = c.class_name; });
    }
    
    const { data: rosterData } = await sb.from('classcast_roster').select('student_email, student_name, class_id').in('class_id', cIds);
    window.currentRosterMap = {};
    window.currentClassMap = {}; // NEW: Map email to class name
    const validRosterEmails = new Set();
    if (rosterData) {
        rosterData.forEach(r => { 
            if (r.student_name && r.student_email) {
                window.currentRosterMap[r.student_email] = r.student_name;
                window.currentClassMap[r.student_email] = classIdToName[r.class_id] || 'Unknown Class';
            }
            validRosterEmails.add(r.student_email);
        });
    }

    currentProgressData = (pData || []).filter(p => validRosterEmails.has(p.student_email));
    await loadProgressFlags(assignId);
    renderProgressGrid();
};

function renderProgressGrid() {
    const thead = document.getElementById('progressTableHeader');
    const tbody = document.getElementById('progressTableBody');

    if (currentProgressData.length === 0) {
        thead.innerHTML = '<tr><th style="padding: 20px; text-align: center; color: #666;">No student data found for this assignment yet.</th></tr>';
        tbody.innerHTML = '';
        return;
    }

    let displayData = currentProgressData;
    if (filterNeedsGrading) {
        displayData = currentProgressData.filter(p => {
            let answers = typeof p.student_answers === 'string' ? JSON.parse(p.student_answers || '{}') : (p.student_answers || {});
            return currentProgressQuestions.some(q => {
                let ansData = answers[q.id];
                return ansData && (q.question_type === 'open' || !q.question_type) && (ansData.isCorrect === null || ansData.isCorrect === undefined);
            });
        });
    }

    // FEATURE 2: Apply sorting
    const sortBy = window.currentProgressSort || 'class';
    displayData.sort((a, b) => {
        const aEmail = a.student_email || '';
        const bEmail = b.student_email || '';
        const aName = window.currentRosterMap[aEmail] || aEmail.split('@')[0] || '';
        const bName = window.currentRosterMap[bEmail] || bEmail.split('@')[0] || '';
        const aClass = window.currentClassMap[aEmail] || '';
        const bClass = window.currentClassMap[bEmail] || '';
        
        // FIXED: Extract last name properly for compound names like "Van Der Berg"
        // Assumes "FirstName LastName(s)" - everything after first word is last name
        const extractLastName = (fullName) => {
            if (!fullName) return '';
            const parts = fullName.trim().split(' ');
            if (parts.length === 1) return parts[0]; // Single name like "Ahmed"
            return parts.slice(1).join(' '); // "Jane Van Der Berg" → "Van Der Berg"
        };
        
        const aLastName = extractLastName(aName);
        const bLastName = extractLastName(bName);

        if (sortBy === 'name-asc') return aName.localeCompare(bName);
        if (sortBy === 'name-desc') return bName.localeCompare(aName);
        if (sortBy === 'lastname-asc') return aLastName.localeCompare(bLastName);
        if (sortBy === 'lastname-desc') return bLastName.localeCompare(aLastName);
        if (sortBy === 'class') {
            const classCompare = aClass.localeCompare(bClass);
            if (classCompare !== 0) return classCompare;
            // Secondary sort by last name within same class
            return aLastName.localeCompare(bLastName);
        }
        if (sortBy === 'status') return (b.status === 'completed' ? 1 : 0) - (a.status === 'completed' ? 1 : 0);
        
        if (sortBy === 'score-high' || sortBy === 'score-low') {
            let aAnswers = typeof a.student_answers === 'string' ? JSON.parse(a.student_answers || '{}') : (a.student_answers || {});
            let bAnswers = typeof b.student_answers === 'string' ? JSON.parse(b.student_answers || '{}') : (b.student_answers || {});
            let aCorrect = 0, bCorrect = 0;
            currentProgressQuestions.forEach(q => {
                aCorrect += creditOf(aAnswers[q.id]);
                bCorrect += creditOf(bAnswers[q.id]);
            });
            const totalQ = currentProgressQuestions.length || 1;
            const aScore = (aCorrect / totalQ) * 100;
            const bScore = (bCorrect / totalQ) * 100;
            return sortBy === 'score-high' ? bScore - aScore : aScore - bScore;
        }
        
        return 0;
    });

    let headerHtml = `<tr>
        <th style="position: sticky; left: 0; background: #f8f9fa; z-index: 2; border-right: 2px solid #ccc;">Student</th>
        <th>Class</th>
        <th>Status</th>
        <th>Audio Reached</th>
        <th>Total Time Spent</th>
        <th style="text-align:center;">Rewinds</th>
        <th>Score</th>`;
    
    currentProgressQuestions.forEach((q, i) => {
        let typeLabel = q.question_type ? q.question_type.toUpperCase() : 'OPEN';
        headerHtml += `<th style="min-width: 200px;">
            Q${i+1} (${typeLabel})<br>
            <span style="font-size:0.75rem; font-weight:normal; color:#666;">@ ${q.trigger_second}s</span>
            <button onclick="showQuestionPreview(${i})" style="margin-left: 6px; background: none; border: 1px solid #0079D3; color: #0079D3; border-radius: 50%; width: 20px; height: 20px; cursor: pointer; font-size: 0.75rem; line-height: 1; padding: 0;" title="View full question">?</button>
            ${(q.question_type || 'open') === 'open' ? `<br><button onclick="openAIGrader(${i})" style="margin-top:4px; background:#6a1b9a; color:#fff; border:none; border-radius:4px; cursor:pointer; font-size:0.75rem; padding:3px 8px;" title="Grade this question's answers with Claude">🤖 AI Grade</button>` : ''}
        </th>`;
    });
    headerHtml += `</tr>`;
    thead.innerHTML = headerHtml;

    if (displayData.length === 0 && filterNeedsGrading) {
        tbody.innerHTML = '<tr><td colspan="100%" style="padding: 20px; text-align: center; color: #1e8e3e; font-weight: bold;">🎉 All caught up! No grading needed.</td></tr>';
        return;
    }

    let bodyHtml = '';
    displayData.forEach(p => {
        let answers = typeof p.student_answers === 'string' ? JSON.parse(p.student_answers || '{}') : (p.student_answers || {});
        
        let correctCount = 0;
        let totalQuestions = currentProgressQuestions.length; 
        
        currentProgressQuestions.forEach(q => { correctCount += creditOf(answers[q.id]); });
        
        let scoreText = totalQuestions > 0 ? `${Math.round((correctCount/totalQuestions)*100)}% (${fmtPts(correctCount)}/${totalQuestions})` : 'N/A';
        let reachedText = formatTime(p.furthest_second || 0);
        let timeSpentText = formatTime(p.total_session_seconds || 0);

        let safeEmail = p.student_email || '';
        let displayName = window.currentRosterMap[safeEmail] || safeEmail.split('@')[0] || 'Unknown Student';
        let className = window.currentClassMap[safeEmail] || 'Unknown Class';
        const flagCount = currentProgressQuestions.filter(q => getFlag(safeEmail, q.id)).length;

        bodyHtml += `<tr>
            <td style="position: sticky; left: 0; background: #fff; z-index: 1; border-right: 2px solid #ccc;">
                <a href="#" onclick="openStudentHistory('${safeEmail}'); return false;" title="See all of this student's written answers and flags" style="color:inherit; text-decoration:none;"><strong>${displayName}</strong></a>
                ${flagCount ? `<span style="background:#ffebee; color:#c62828; border-radius:10px; padding:1px 7px; font-size:0.75rem; font-weight:bold; margin-left:4px;" title="${flagCount} flagged answer${flagCount === 1 ? '' : 's'} on this assignment">🚩 ${flagCount}</span>` : ''}
                <div style="font-size: 0.75rem; color: #888;">${safeEmail}</div>
            </td>
            <td><span style="background: #e3f2fd; color: #0079D3; padding: 2px 8px; border-radius: 12px; font-size: 0.8rem;">${className}</span></td>
            <td>${p.status === 'completed' ? '✅ Complete' : '🔄 In Progress'}</td>
            <td style="font-family: monospace;">${reachedText}</td>
            <td style="font-family: monospace;">${timeSpentText}</td>
            <td style="text-align:center;">${p.rewind_count || 0}</td>
            <td><strong>${scoreText}</strong></td>`;
        
        currentProgressQuestions.forEach(q => {
            let ansData = answers[q.id];
            if (!ansData) {
                bodyHtml += `<td style="color:#aaa; font-style:italic; background: #f9f9f9;">No Answer</td>`;
            } else {
                let bgColor = '#fff3e0'; 
                if (ansData.isCorrect === true) bgColor = '#e8f5e9'; 
                else if (ansData.isCorrect === 'partial') bgColor = '#fff9c4';
                else if (ansData.isCorrect === false) bgColor = '#ffebee'; 

                let ansText = '';
                if (q.question_type === 'mc') {
                    let opts = typeof q.options === 'string' ? JSON.parse(q.options || '{}') : (q.options || {});
                    let letter = ansData.answer; 
                    ansText = letter ? `${letter.toUpperCase()}: ${opts[letter] || ''}` : 'No Answer';
                } else {
                    ansText = Array.isArray(ansData.answer) ? ansData.answer.join(', ') : escapeHTML(ansData.answer);
                }
                
                const flag = getFlag(safeEmail, q.id);
                let gradingButtons = '';
                if ((q.question_type || 'open') === 'open') {
                    gradingButtons = `<div style="margin-top: 8px; display:flex; gap: 5px; flex-wrap:wrap;">
                        <button onclick="gradeAnswer('${safeEmail}', ${p.assignment_id}, ${q.id}, true)" style="background:#1e8e3e; color:white; border:none; border-radius:3px; cursor:pointer; font-size:0.75rem; padding:4px 8px;">✅ Correct</button>
                        <button onclick="gradeAnswer('${safeEmail}', ${p.assignment_id}, ${q.id}, 'partial')" style="background:#f9a825; color:#000; border:none; border-radius:3px; cursor:pointer; font-size:0.75rem; padding:4px 8px;">½ Partial</button>
                        <button onclick="gradeAnswer('${safeEmail}', ${p.assignment_id}, ${q.id}, false)" style="background:#c62828; color:white; border:none; border-radius:3px; cursor:pointer; font-size:0.75rem; padding:4px 8px;">❌ Incorrect</button>
                        <button onclick="toggleFlag('${safeEmail}', ${p.assignment_id}, ${q.id})" title="${flag ? 'Remove the flag' : 'Flag this answer (only you see flags)'}" style="background:${flag ? '#c62828' : '#fff'}; color:${flag ? '#fff' : '#c62828'}; border:1px solid #c62828; border-radius:3px; cursor:pointer; font-size:0.75rem; padding:4px 8px;">🚩</button>
                    </div>`;
                }

                bodyHtml += `<td style="background-color: ${bgColor}; white-space: normal; word-wrap: break-word;${flag ? ' box-shadow: inset 0 0 0 2px #c62828;' : ''}">
                    <div style="font-size: 0.9rem;">${ansText}</div>
                    ${ansData.feedback ? `<div style="font-size:0.78rem; color:#555; font-style:italic; margin-top:6px;">💬 ${escapeHTML(ansData.feedback)}</div>` : ''}
                    ${flag ? `<div style="font-size:0.78rem; color:#c62828; font-weight:bold; margin-top:6px;">🚩 ${escapeHTML(flag.reason || 'Flagged')}</div>` : ''}
                    ${gradingButtons}
                </td>`;
            }
        });
        bodyHtml += `</tr>`;
    });
    tbody.innerHTML = bodyHtml;
}

window.gradeAnswer = async function(email, assignId, questionId, isCorrect) {
    let pRow = currentProgressData.find(p => p.student_email === email && p.assignment_id === assignId);
    if (!pRow) return;
    let answers = typeof pRow.student_answers === 'string' ? JSON.parse(pRow.student_answers || '{}') : (pRow.student_answers || {});
    if (!answers[questionId]) answers[questionId] = {};
    answers[questionId].isCorrect = isCorrect;
    answers[questionId].credit = isCorrect === true ? 1 : (isCorrect === 'partial' ? 0.5 : 0);
    pRow.student_answers = answers; 
    const { error } = await sb.from('classcast_progress').update({ student_answers: answers }).eq('student_email', email).eq('assignment_id', assignId);
    if (error) alert("Grade did not save: " + error.message);
    renderProgressGrid(); 
};

window.exportStudentData = async function() {
    const assignId = document.getElementById('progressAssignmentSelect').value;
    if (!assignId) return alert("Please select an assignment from the dropdown first to export its detailed data.");
    
    const assignDropdown = document.getElementById('progressAssignmentSelect');
    const assignName = assignDropdown.options[assignDropdown.selectedIndex].text;

    let csv = "Student Name,Student Email,Class,Raw Score,Percentage,Status,Audio Reached,Total Time Spent,Rewind Count";
    currentProgressQuestions.forEach((q, i) => { csv += `,Q${i+1} (${q.question_type || 'open'})`; });
    csv += "\n";

    currentProgressData.forEach(p => {
        let answers = typeof p.student_answers === 'string' ? JSON.parse(p.student_answers || '{}') : (p.student_answers || {});
        let correctCount = 0; let totalQuestions = currentProgressQuestions.length; 
        
        currentProgressQuestions.forEach(q => { correctCount += creditOf(answers[q.id]); });
        
        let rawScore = totalQuestions > 0 ? `${fmtPts(correctCount)}/${totalQuestions}` : 'N/A';
        let percentScore = totalQuestions > 0 ? `${Math.round((correctCount/totalQuestions)*100)}%` : 'N/A';
        let reachedText = formatTime(p.furthest_second || 0);
        let timeSpentText = formatTime(p.total_session_seconds || 0);

        let safeEmail = p.student_email || '';
        let displayName = window.currentRosterMap[safeEmail] || safeEmail.split('@')[0] || 'Unknown';
        let className = window.currentClassMap[safeEmail] || 'Unknown Class';

        csv += `"${displayName}","${safeEmail}","${className}","${rawScore}","${percentScore}","${p.status}","${reachedText}","${timeSpentText}","${p.rewind_count || 0}"`;
        
        currentProgressQuestions.forEach(q => {
            let ansData = answers[q.id];
            if (!ansData) csv += `,"No Answer"`;
            else {
                let ansText = '';
                if (q.question_type === 'mc') {
                    let opts = typeof q.options === 'string' ? JSON.parse(q.options || '{}') : (q.options || {});
                    let letter = ansData.answer;
                    ansText = letter ? `${letter.toUpperCase()}: ${opts[letter] || ''}` : 'No Answer';
                } else ansText = Array.isArray(ansData.answer) ? ansData.answer.join(', ') : (ansData.answer || '');
                
                let gradeStr = ansData.isCorrect === true ? ' [Correct]' : (ansData.isCorrect === 'partial' ? ' [Partial]' : (ansData.isCorrect === false ? ' [Incorrect]' : ' [Ungraded]'));
                if (ansData.feedback) gradeStr += ` Feedback: ${ansData.feedback}`;
                csv += `,"${String(ansText).replace(/"/g, '""')}${gradeStr}"`;
            }
        });
        csv += "\n";
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `ClassCast_${assignName.replace(/[^a-z0-9]/gi, '_')}.csv`);
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
};



// ==========================================
// CLASSCAST: PODCAST SEARCH ENGINE
// ==========================================

window.searchPodcasts = async function() {
    const query = document.getElementById('podcastSearchInput').value.trim();
    const resultsContainer = document.getElementById('podcastSearchResults');
    
    if (!query) return;
    
    resultsContainer.innerHTML = '<div style="text-align: center; font-size: 1.2rem; color: #666; padding: 40px;">Searching database... 🎧</div>';
    
    try {
        const url = `https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&term=${encodeURIComponent(query)}&limit=15`;
        const response = await fetch(url);
        const data = await response.json();
        
        if (!data.results || data.results.length === 0) {
            resultsContainer.innerHTML = '<div style="text-align: center; font-size: 1.2rem; color: #666; padding: 40px;">No episodes found. Try a different search term.</div>';
            return;
        }
        
        let html = '';
        data.results.forEach(ep => {
            const title = ep.trackName || 'Unknown Episode';
            const podcastName = ep.collectionName || 'Unknown Podcast';
            const audioUrl = ep.episodeUrl; 
            const artwork = ep.artworkUrl160 || ep.artworkUrl600 || '';
            
            let durationStr = 'Unknown Length';
            if (ep.trackTimeMillis) {
                const totalSeconds = Math.floor(ep.trackTimeMillis / 1000);
                const hours = Math.floor(totalSeconds / 3600);
                const minutes = Math.floor((totalSeconds % 3600) / 60);
                durationStr = hours > 0 ? `${hours} hr ${minutes} min` : `${minutes} min`;
            }
            
            if (!audioUrl) return; 
            
            const safeTitle = title.replace(/'/g, "\\'").replace(/"/g, "&quot;");
            const safeAudioUrl = audioUrl.replace(/'/g, "\\'").replace(/"/g, "&quot;");
            
            html += `
                <div style="background: white; border: 1px solid #e0e0e0; border-radius: 12px; padding: 20px; display: flex; gap: 25px; align-items: center; transition: transform 0.2s, box-shadow 0.2s;" onmouseover="this.style.boxShadow='0 6px 15px rgba(0,0,0,0.1)'; this.style.transform='translateY(-2px)'" onmouseout="this.style.boxShadow='none'; this.style.transform='translateY(0)'">
                    
                    ${artwork ? `<img src="${artwork}" style="width: 120px; height: 120px; border-radius: 8px; object-fit: cover; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">` : ''}
                    
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-size: 0.85rem; color: #673ab7; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">${podcastName}</div>
                        <h3 style="margin: 5px 0 10px 0; color: #333; font-size: 1.3rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${title}</h3>
                        <div style="font-size: 0.9rem; color: #888; margin-bottom: 15px; font-weight: 600;">⏱️ ${durationStr}</div>
                        
                        <audio controls style="width: 100%; height: 35px; outline: none;" preload="none">
                            <source src="${audioUrl}" type="audio/mpeg">
                        </audio>
                    </div>
                    
                    <div style="padding-left: 10px;">
                        <button onclick="selectPodcastEpisode('${safeAudioUrl}', '${safeTitle}')" style="background: #2e7d32; color: white; border: none; padding: 15px 25px; border-radius: 8px; cursor: pointer; font-weight: bold; font-size: 1rem; white-space: nowrap; box-shadow: 0 2px 5px rgba(46,125,50,0.3);">
                            Select Episode ➔
                        </button>
                    </div>
                </div>
            `;
        });
        
        resultsContainer.innerHTML = html;
        
    } catch (err) {
        console.error("Search error:", err);
        resultsContainer.innerHTML = '<div style="text-align: center; font-size: 1.2rem; color: #d32f2f; padding: 40px;">Error connecting to search database. Please try again.</div>';
    }
};

window.selectPodcastEpisode = function(audioUrl, title) {
    // 1. Fill in the Assignment Title
    const titleInput = document.getElementById('newAssignTitle');
    if (titleInput) {
        titleInput.value = title;
    }
    
    // 2. Switch the Audio Source radio button to "Dropbox/Link" mode
    const linkRadioBtn = document.querySelector('input[name="audioSourceType"][value="dropbox"]');
    if (linkRadioBtn) {
        linkRadioBtn.checked = true;
        
        // Trigger your existing UI toggle to show the URL box
        if (typeof toggleAudioSourceUI === 'function') {
            toggleAudioSourceUI();
        }
    }

    // 3. Fill in the newly revealed Audio URL box
    const urlInput = document.getElementById('newAssignAudioUrl');
    if (urlInput) {
        urlInput.value = audioUrl;
    }
    
    // 4. Close the Studio Overlay
    document.getElementById('classcastStudio').style.display = 'none';
    
    // 5. Scroll the teacher smoothly back to the Create Assignment section
    if (titleInput) {
        titleInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Optional: Briefly flash the title box green so they see what changed
        titleInput.style.transition = 'background-color 0.5s';
        titleInput.style.backgroundColor = '#e8f5e9'; // Light green
        setTimeout(() => { titleInput.style.backgroundColor = ''; }, 1500);
    }
};



// ==========================================
// AUDIO TRIMMER / SKIP ZONES LOGIC
// ==========================================

let currentSkipZones = []; // Holds the cuts before saving

window.addSkipZone = function() {
    const startStr = document.getElementById('skipStart').value.trim();
    const endStr = document.getElementById('skipEnd').value.trim();

    const startSec = parseTimeToSeconds(startStr);
    const endSec = parseTimeToSeconds(endStr);

    if (startSec === null || endSec === null || startSec >= endSec) {
        alert("Invalid times. Use MM:SS format, and ensure Start is before End.");
        return;
    }

    if (currentSkipZones.some(z => Math.round(z.start) === startSec && Math.round(z.end) === endSec)) {
        alert("That skip zone is already in the list.");
        return;
    }
    currentSkipZones.push({ start: startSec, end: endSec, label: `${formatTime(startSec)} - ${formatTime(endSec)}` });
    document.getElementById('skipStart').value = '';
    document.getElementById('skipEnd').value = '';
    renderSkipZones();
};

window.renderSkipZones = function() {
    const list = document.getElementById('skipZonesList');
    if(!list) return;
    list.innerHTML = '';
    currentSkipZones.forEach((zone, index) => {
        const li = document.createElement('li');
        li.style.cssText = "display: flex; justify-content: space-between; background: #fff; padding: 8px 12px; margin-bottom: 5px; border: 1px solid #ccc; border-radius: 4px; font-size: 0.9rem;";
        li.innerHTML = `
            <span>⏭️ Skip: <b>${zone.label}</b></span>
            <button type="button" onclick="removeSkipZone(${index})" style="color: red; border: none; background: none; cursor: pointer; font-weight: bold;">✖</button>
        `;
        list.appendChild(li);
    });
};

window.removeSkipZone = function(index) {
    currentSkipZones.splice(index, 1);
    renderSkipZones();
};

function parseTimeToSeconds(timeStr) {
    if (!timeStr) return null;
    const parts = timeStr.split(':');
    if (parts.length !== 2) return null;
    const m = parseInt(parts[0], 10);
    const s = parseInt(parts[1], 10);
    if (isNaN(m) || isNaN(s)) return null;
    return (m * 60) + s;
}

// ==========================================
// FEATURE 1: Question Preview Modal
// ==========================================
window.showQuestionPreview = function(questionIndex) {
    const q = currentProgressQuestions[questionIndex];
    if (!q) return;
    
    let optionsHtml = '';
    if (q.question_type === 'mc') {
        const opts = typeof q.options === 'string' ? JSON.parse(q.options || '{}') : (q.options || {});
        optionsHtml = `
            <div style="margin-top: 15px;">
                <strong>Answer Choices:</strong>
                <ul style="margin-top: 8px; padding-left: 20px;">
                    <li><strong>A:</strong> ${escapeHTML(opts.a || '')}</li>
                    <li><strong>B:</strong> ${escapeHTML(opts.b || '')}</li>
                    <li><strong>C:</strong> ${escapeHTML(opts.c || '')}</li>
                    <li><strong>D:</strong> ${escapeHTML(opts.d || '')}</li>
                </ul>
                <div style="margin-top: 10px; padding: 10px; background: #e8f5e9; border-left: 4px solid #4caf50; border-radius: 4px;">
                    <strong>Correct Answer:</strong> ${String(q.correct_answer).toUpperCase()}
                </div>
            </div>
        `;
    } else if (q.question_type === 'tf') {
        optionsHtml = `
            <div style="margin-top: 15px; padding: 10px; background: #e8f5e9; border-left: 4px solid #4caf50; border-radius: 4px;">
                <strong>Correct Answer:</strong> ${q.correct_answer === 'true' ? 'True' : 'False'}
            </div>
        `;
    } else if (q.question_type === 'match') {
        const opts = typeof q.options === 'string' ? JSON.parse(q.options || '{}') : (q.options || {});
        const pairs = opts.pairs || [];
        optionsHtml = `
            <div style="margin-top: 15px;">
                <strong>Matching Pairs:</strong>
                <ul style="margin-top: 8px; padding-left: 20px;">
                    ${pairs.map(p => `<li><strong>${escapeHTML(p.t)}</strong> = ${escapeHTML(p.m)}</li>`).join('')}
                </ul>
            </div>
        `;
    } else {
        optionsHtml = '<div style="margin-top: 15px; color: #666; font-style: italic;">Open-ended question - no specific correct answer required.</div>';
    }
    
    const modal = document.createElement('div');
    modal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 10000;';
    modal.innerHTML = `
        <div style="background: white; padding: 30px; border-radius: 8px; max-width: 600px; max-height: 80vh; overflow-y: auto; box-shadow: 0 4px 20px rgba(0,0,0,0.3);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; border-bottom: 2px solid #eee; padding-bottom: 15px;">
                <h3 style="margin: 0; color: #0079D3;">Question ${questionIndex + 1} Preview</h3>
                <button onclick="this.closest('div[style*=fixed]').remove()" style="background: none; border: none; font-size: 1.5rem; cursor: pointer; color: #666;">&times;</button>
            </div>
            <div style="margin-bottom: 10px;">
                <span style="background: #e3f2fd; color: #0079D3; padding: 4px 10px; border-radius: 12px; font-size: 0.8rem; font-weight: 600;">
                    ${q.question_type ? q.question_type.toUpperCase() : 'OPEN'}
                </span>
                <span style="margin-left: 10px; color: #666; font-size: 0.9rem;">@ ${q.trigger_second}s</span>
            </div>
            <div style="font-size: 1.1rem; font-weight: 600; margin: 15px 0; line-height: 1.5;">
                ${escapeHTML(q.question_text)}
            </div>
            ${optionsHtml}
            <button onclick="this.closest('div[style*=fixed]').remove()" style="margin-top: 20px; background: #0079D3; color: white; border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer; width: 100%; font-weight: 600;">Close</button>
        </div>
    `;
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
    document.body.appendChild(modal);
};

// ==========================================
// FEATURE 2: Sort Function
// ==========================================
window.currentProgressSort = 'class'; // Default to class sorting
window.changeProgressSort = function(sortValue) {
    window.currentProgressSort = sortValue;
    renderProgressGrid();
};

// ==========================================
// FEATURE 4: Assignment Toggle (improved)
// ==========================================
window.toggleAssignmentStatus = async function(assignId, shouldBeOpen) {
    try {
        await sb.from('classcast_assignments').update({ 
            is_manually_closed: !shouldBeOpen
        }).eq('id', assignId);
        
        // Force reload to update UI
        await loadTeacherAssignments();
    } catch (error) {
        console.error('Toggle error:', error);
        alert('Error updating assignment status. Please try again.');
        // Reload anyway to restore correct state
        await loadTeacherAssignments();
    }
};

// ==========================================
// FEATURE 6: Visual Audio Waveform Trimmer
// ==========================================

let wavesurfer = null;
let regionsPlugin = null;
let currentAudioUrl = null;

// Initialize WaveSurfer when audio is loaded
window.loadAudioForTrimming = async function() {
    const sourceType = document.querySelector('input[name="audioSourceType"]:checked').value;
    const loadBtn = document.getElementById('loadAudioBtn');
    let audioUrl = '';
    
    // Show loading spinner
    loadBtn.innerHTML = '⏳ Loading...';
    loadBtn.style.background = '#ff9800';
    loadBtn.disabled = true;
    
    try {
        if (sourceType === 'upload') {
            const file = document.getElementById('newAssignAudioFile').files[0];
            if (!file) {
                loadBtn.innerHTML = '🎵 Load Audio';
                loadBtn.style.background = '#0079D3';
                loadBtn.disabled = false;
                alert('Please select an audio file first');
                return;
            }
            // Create temporary URL for uploaded file
            audioUrl = URL.createObjectURL(file);
        } else {
            audioUrl = document.getElementById('newAssignAudioUrl').value;
            if (!audioUrl) {
                loadBtn.innerHTML = '🎵 Load Audio';
                loadBtn.style.background = '#0079D3';
                loadBtn.disabled = false;
                alert('Please paste a Dropbox link first');
                return;
            }

            // --- ADD THIS FIX FOR BROKEN SSL SERVERS ---
            if (audioUrl.includes('files.civiced.org')) {
                audioUrl = audioUrl.replace('https://', 'http://');
            }
            // -------------------------------------------
                        
            // Handle different URL types
            if (audioUrl.includes('dropbox.com')) {
                // Convert Dropbox URL to direct link
                audioUrl = audioUrl.replace('www.dropbox.com', 'dl.dropboxusercontent.com');
                audioUrl = audioUrl.replace('?dl=0', '').replace('?dl=1', '');
                if (!audioUrl.includes('dl.dropboxusercontent.com')) {
                    audioUrl = audioUrl.replace('dropbox.com', 'dl.dropboxusercontent.com');
                }
            }
        }
        
    console.log('Loading audio from:', audioUrl);
        currentAudioUrl = audioUrl; // Keeps the original URL safe for saving to your database
        
        // Pass raw URL to initializeWaveform - it will handle the proxy
        await initializeWaveform(audioUrl, sourceType);
        
        // Show preview section and update button - SUCCESS
        document.getElementById('waveformPreviewSection').style.display = 'block';
        loadBtn.innerHTML = '✅ Loaded - Reload';
        loadBtn.style.background = '#4caf50';
        loadBtn.disabled = false;
        
    } catch (error) {
        console.error('Error loading audio:', error);
        
        // Reset button to allow retry - FAILURE
        loadBtn.innerHTML = '❌ Failed - Retry';
        loadBtn.style.background = '#d32f2f';
        loadBtn.disabled = false;
        
        // More detailed error message
        let errorMsg = 'Error loading audio. ';
        if (error.message && error.message.includes('CORS')) {
            errorMsg += 'The audio URL may not allow cross-origin access. Try uploading the file directly instead.';
        } else if (error.message) {
            errorMsg += error.message;
        } else {
            errorMsg += 'Please check:\n1. File/URL is valid\n2. File is MP3, WAV, or OGG format\n3. Dropbox links are public\n\nOr use manual time entry instead.';
        }
        alert(errorMsg);
    }
};


async function initializeWaveform(audioUrl, sourceType) {
    // Destroy existing instance if any
    if (wavesurfer) {
        try { wavesurfer.destroy(); } catch (e) { console.warn('Error destroying wavesurfer:', e); }
        wavesurfer = null;
    }
    
    // Create WaveSurfer instance
    wavesurfer = WaveSurfer.create({
        container: '#waveform',
        waveColor: '#ddd',
        progressColor: '#0079D3',
        cursorColor: '#0079D3',
        barWidth: 2,
        barRadius: 3,
        height: 100,
        normalize: true,
        interact: true,
        xhr: { requestHeaders: [{ key: 'cache-control', value: 'no-cache' }], withCredentials: false }
    });
    
    // Load regions plugin  
    regionsPlugin = wavesurfer.registerPlugin(WaveSurfer.Regions.create());
    
    // --- SMART HANDLES ENABLED ---
    window._enableSkipDrag = () => {
        if (window._dragSelUnsub || !regionsPlugin) return;
        window._dragSelUnsub = regionsPlugin.enableDragSelection({ color: 'rgba(244, 67, 54, 0.3)' });
    };
    window._disableSkipDrag = () => {
        if (window._dragSelUnsub) { try { window._dragSelUnsub(); } catch (e) {} }
        window._dragSelUnsub = null;
    };
    window._dragSelUnsub = null;
    if (waveformClickMode === 'question') window._disableSkipDrag(); else window._enableSkipDrag();

    // Question placement: wavesurfer reports where you clicked as a fraction of the WHOLE track (works when zoomed/scrolled)
    wavesurfer.on('click', (relativeX) => {
        if (waveformClickMode !== 'question') return;
        const duration = wavesurfer.getDuration();
        if (!duration) return;
        handleWaveformQuestionClick(Math.max(0, Math.floor(relativeX * duration)));
    });
    
    wavesurfer.on('error', (error) => { console.error('WaveSurfer error:', error); throw error; });
    
    // Determine how to load based on source type
    if (sourceType === 'upload') {
        // Uploaded files - use blob URL directly (no proxy)
        console.log('[UPLOAD] Loading blob URL directly');
        await wavesurfer.load(audioUrl);
        
    } else if (audioUrl.includes('files.civiced.org')) {
        // Special handling for civiced.org (broken SSL certificate)
        // The library preview loads it DIRECTLY - let's try that approach!
        let loaded = false;
        let lastError = null;
        const myProxy = "https://classcastproxy.wkwilson19.workers.dev/?url=";
        
        // Attempt 1: Direct load with HTTP (NO PROXY - just like library preview!)
        console.log('[CIVICED] Attempt 1: Direct HTTP load (no proxy - like library preview)');
        try {
            const httpUrl = audioUrl.replace('https://', 'http://');
            console.log('[CIVICED] URL:', httpUrl);
            await wavesurfer.load(httpUrl);
            console.log('[CIVICED] ✅ SUCCESS! Direct HTTP worked!');
            loaded = true;
        } catch (error) {
            console.log('[CIVICED] ❌ Direct load failed:', error.message);
            lastError = error;
        }
        
        // Attempt 2: Try Cloudflare proxy with HTTP
        if (!loaded) {
            console.log('[CIVICED] Attempt 2: Cloudflare proxy + HTTP');
            try {
                const httpUrl = audioUrl.replace('https://', 'http://');
                await wavesurfer.load(myProxy + encodeURIComponent(httpUrl));
                console.log('[CIVICED] ✅ SUCCESS! Proxy + HTTP worked!');
                loaded = true;
            } catch (error) {
                console.log('[CIVICED] ❌ Proxy + HTTP failed:', error.message);
                lastError = error;
            }
        }
        
        // Attempt 3: Try Cloudflare proxy with HTTPS
        if (!loaded) {
            console.log('[CIVICED] Attempt 3: Cloudflare proxy + HTTPS');
            try {
                await wavesurfer.load(myProxy + encodeURIComponent(audioUrl));
                console.log('[CIVICED] ✅ SUCCESS! Proxy + HTTPS worked!');
                loaded = true;
            } catch (error) {
                console.log('[CIVICED] ❌ Proxy + HTTPS failed:', error.message);
                lastError = error;
            }
        }
        
        // If all attempts failed, throw the last error
        if (!loaded && lastError) {
            console.error('[CIVICED] ❌❌❌ All 3 methods failed!');
            console.error('[CIVICED] This is strange because library preview works!');
            throw lastError;
        }
        
    } else {
        // All other external URLs - use your Cloudflare proxy
        const myProxy = "https://classcastproxy.wkwilson19.workers.dev/?url=";
        
        // Load audio via proxy (encode ONCE here)
        console.log('[PROXY] Loading via proxy:', myProxy + encodeURIComponent(audioUrl));
        await wavesurfer.load(myProxy + encodeURIComponent(audioUrl));
    }    
    

    
    const onWaveformReady = () => {
        const duration = wavesurfer.getDuration();
        document.getElementById('waveformTime').innerText = `0:00 / ${formatTime(duration)}`;
        loadExistingRegions(); // Load any previously saved cuts (also redraws question markers)
        
        // Reset zoom slider when new audio loads
        const zoomSlider = document.getElementById('waveZoom');
        if (zoomSlider) zoomSlider.value = 10;
    };
    wavesurfer.on('decode', onWaveformReady);
    // load() above is awaited, so decoding has usually already finished before 'decode' is attached
    if (wavesurfer.getDuration() > 0) onWaveformReady();
    
    // --- FEATURE 2: PREVIEW SKIP ZONES ---
    wavesurfer.on('timeupdate', (currentTime) => {
        const duration = wavesurfer.getDuration();
        document.getElementById('waveformTime').innerText = `${formatTime(currentTime)} / ${formatTime(duration)}`;
        
        // If the playhead enters a skip zone, jump immediately to the end of it!
        const activeZone = currentSkipZones.find(z => currentTime >= z.start && currentTime < z.end);
        if (activeZone) {
            wavesurfer.setTime(activeZone.end);
        }
    });
    
    regionsPlugin.on('region-created', (region) => {
        if (String(region.id).startsWith('qmark-')) return;
        if (_redrawingRegions) return; // a redraw of an existing zone, not a new one
        const exists = currentSkipZones.find(z => z.regionId === region.id);
        if (!exists) {
            currentSkipZones.push({
                start: region.start,
                end: region.end,
                label: `${formatTime(region.start)} - ${formatTime(region.end)}`,
                regionId: region.id 
            });
            if (window.renderSkipZones) window.renderSkipZones(true); 
        }
    });

    regionsPlugin.on('region-updated', (region) => {
        if (String(region.id).startsWith('qmark-')) return;
        const index = currentSkipZones.findIndex(z => z.regionId === region.id);
        if (index !== -1) {
            currentSkipZones[index].start = region.start;
            currentSkipZones[index].end = region.end;
            currentSkipZones[index].label = `${formatTime(region.start)} - ${formatTime(region.end)}`;
            if (window.renderSkipZones) window.renderSkipZones(true);
        }
    });
}

let _redrawingRegions = false; // true while we redraw saved zones, so they aren't re-added as new ones

function loadExistingRegions() {
    if (!regionsPlugin || !wavesurfer) return;
    _redrawingRegions = true;
    try {
    regionsPlugin.clearRegions();
    
    currentSkipZones.forEach((zone) => {
        const duration = wavesurfer.getDuration();
        if (zone.start < duration && zone.end <= duration) {
            const region = regionsPlugin.addRegion({
                start: zone.start,
                end: zone.end,
                color: 'rgba(244, 67, 54, 0.3)',
                drag: true,
                resize: true
            });
            // Update the zone with the new visual region ID so they stay linked
            zone.regionId = region.id; 
        }
    });
    } finally { _redrawingRegions = false; }
    renderQuestionMarkers();
}

window.addSkipZoneVisual = function() {
    if (!wavesurfer) {
        alert('Please load audio first using the "Load Audio" button');
        return;
    }
    
    const currentTime = wavesurfer.getCurrentTime();
    const duration = wavesurfer.getDuration();
    
    // Programmatically add a 10-second region starting from the playhead
    const start = currentTime;
    const end = Math.min(currentTime + 10, duration);
    
    // This automatically triggers the 'region-created' event above!
    regionsPlugin.addRegion({
        start: start,
        end: end,
        color: 'rgba(244, 67, 54, 0.3)',
        drag: true,
        resize: true
    });
};


// --- FEATURE 1: ZOOM CONTROLLER ---
window.setWaveformZoom = function(minPxPerSec) {
    if (wavesurfer) {
        wavesurfer.zoom(Number(minPxPerSec));
    }
};


window.togglePlayback = function() {
    if (!wavesurfer) {
        alert('Please load audio first');
        return;
    }
    
    const btn = document.getElementById('playPauseWave');
    if (wavesurfer.isPlaying()) {
        wavesurfer.pause();
        btn.innerHTML = '▶ Play';
        btn.style.background = '#4caf50';
    } else {
        wavesurfer.play();
        btn.innerHTML = '⏸ Pause';
        btn.style.background = '#ff9800';
    }
};

// ==========================================
// VISUAL EDITOR SYNC LOGIC
// ==========================================

// 1. Safely backup the original render function
if (!window.originalRenderSkipZones) {
    window.originalRenderSkipZones = window.renderSkipZones;
}

// 2. Override the render function to sync with the visual editor
window.renderSkipZones = function(skipVisualUpdate = false) {
    // Run the normal text-list rendering
    if (window.originalRenderSkipZones) window.originalRenderSkipZones();
    
    // Only update the visual boxes if we aren't actively dragging/creating them
    if (!skipVisualUpdate && typeof wavesurfer !== 'undefined' && wavesurfer && typeof regionsPlugin !== 'undefined' && regionsPlugin) {
        loadExistingRegions();
    }
};

// 3. Safely backup the original remove function
if (!window.originalRemoveSkipZone) {
    window.originalRemoveSkipZone = window.removeSkipZone;
}

// 4. Override remove to delete the red box if the teacher clicks 'X' in the list
window.removeSkipZone = function(index) {
    const zone = currentSkipZones[index];
    
    // Remove visual region from the waveform if it exists
    if (zone && zone.regionId && typeof regionsPlugin !== 'undefined' && regionsPlugin) {
        const regions = regionsPlugin.getRegions();
        const region = regions.find(r => r.id === zone.regionId);
        if (region) {
            region.remove();
        }
    }
    
    // Run the normal text-list removal
    if (window.originalRemoveSkipZone) window.originalRemoveSkipZone(index);
};

// 5. Clean up when canceling edit
if (!window.originalCancelEdit) {
    window.originalCancelEdit = window.cancelEdit;
}

window.cancelEdit = function() {
    if (typeof wavesurfer !== 'undefined' && wavesurfer) {
        wavesurfer.destroy();
        wavesurfer = null;
        regionsPlugin = null;
        const previewSec = document.getElementById('waveformPreviewSection');
        if (previewSec) previewSec.style.display = 'none';
        
        const loadBtn = document.getElementById('loadAudioBtn');
        if (loadBtn) {
            loadBtn.innerHTML = '🎵 Load Audio';
            loadBtn.style.background = '#0079D3';
        }
    }
    if (window.originalCancelEdit) window.originalCancelEdit();
};

// ==========================================
// FOLDER MANAGEMENT (Manage Files Tab)
// ==========================================

window.createNewFolder = function() {
    const folderName = prompt('Enter new folder name:');
    if (!folderName || folderName.trim() === '') return;
    
    const trimmedName = folderName.trim();
    
    if (trimmedName.toLowerCase() === 'general') {
        return alert('"General" is a reserved folder name. Please choose another name.');
    }
    
    alert(`Folder "${trimmedName}" will be created when you add an assignment to it.\n\nTo use this folder:\n1. Create or edit an assignment\n2. Type "${trimmedName}" in the Folder field\n3. Save the assignment`);
};

window.renameFolder = async function(oldName, fromManageFiles = false) {
    const newName = prompt(`Rename folder "${oldName}" to:`, oldName);
    if (!newName || newName.trim() === '' || newName === oldName) return;
    
    const trimmedName = newName.trim();
    
    if (trimmedName.toLowerCase() === 'general' && oldName.toLowerCase() !== 'general') {
        return alert('"General" is a reserved folder name. Please choose another name.');
    }
    
    // Check if new name already exists
    const { data: existing } = await sb.from('classcast_assignments').select('id').eq('folder_name', trimmedName).limit(1);
    if (existing && existing.length > 0) {
        return alert(`Folder "${trimmedName}" already exists. Choose a different name.`);
    }
    
    // Update all assignments with this folder
    const { error } = await sb.from('classcast_assignments')
        .update({ folder_name: trimmedName })
        .eq('folder_name', oldName);
    
    if (error) {
        alert('Error renaming folder: ' + error.message);
    } else {
        alert(`Folder renamed from "${oldName}" to "${trimmedName}"`);
        if (fromManageFiles) {
            loadManageFiles();
        } else if (typeof loadFolderList === 'function') {
            loadFolderList();
        }
        if (typeof loadTeacherAssignments === 'function') loadTeacherAssignments();
    }
};

window.deleteFolder = async function(folderName, fromManageFiles = false) {
    const { data: assignments } = await sb.from('classcast_assignments').select('id').eq('folder_name', folderName);
    const count = assignments ? assignments.length : 0;
    
    if (!confirm(`Delete folder "${folderName}"?\n\nThis will move ${count} assignment${count !== 1 ? 's' : ''} to the "General" folder.\n\nThe assignments themselves will NOT be deleted.`)) {
        return;
    }
    
    // Move all assignments to General folder
    const { error } = await sb.from('classcast_assignments')
        .update({ folder_name: 'General' })
        .eq('folder_name', folderName);
    
    if (error) {
        alert('Error deleting folder: ' + error.message);
    } else {
        alert(`Folder "${folderName}" deleted. ${count} assignment${count !== 1 ? 's' : ''} moved to "General".`);
        if (fromManageFiles) {
            loadManageFiles();
        } else if (typeof loadFolderList === 'function') {
            loadFolderList();
        }
        if (typeof loadTeacherAssignments === 'function') loadTeacherAssignments();
    }
};

// Old modal-based function (kept for backwards compatibility but not used)
window.manageFolders = function() {
    alert('Folder management has moved to the "Manage Files" tab!\n\nClick the "📁 Manage Files" button in the navigation to organize your folders.');
};

// ==========================================
// VISUAL QUESTION PLACEMENT ON WAVEFORM
// ==========================================

let waveformClickMode = 'skip'; // 'skip' or 'question'
let selectedQuestionType = null;

window.setWaveformMode = function(mode) {
    waveformClickMode = mode;
    const questionSelector = document.getElementById('questionTypeSelector');
    
    if (mode === 'question') {
        if (window._disableSkipDrag) window._disableSkipDrag();
        questionSelector.style.display = 'block';
        // Change waveform cursor
        const waveformEl = document.getElementById('waveform');
        if (waveformEl) waveformEl.style.cursor = 'pointer';
    } else {
        if (window._enableSkipDrag) window._enableSkipDrag();
        questionSelector.style.display = 'none';
        selectedQuestionType = null;
        const waveformEl = document.getElementById('waveform');
        if (waveformEl) waveformEl.style.cursor = 'crosshair';
        // Reset button highlights
        document.querySelectorAll('.question-type-btn').forEach(btn => {
            btn.style.opacity = '1';
            btn.style.transform = 'none';
        });
    }
};

// Set up question type button clicks
document.addEventListener('DOMContentLoaded', function() {
    setTimeout(() => {
        const btns = document.querySelectorAll('.question-type-btn');
        btns.forEach(btn => {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                
                selectedQuestionType = this.getAttribute('data-qtype');
                
                // Visual feedback - highlight selected button
                btns.forEach(b => {
                    if (b === this) {
                        b.style.opacity = '1';
                        b.style.transform = 'scale(1.05)';
                        b.style.boxShadow = '0 4px 8px rgba(0,0,0,0.3)';
                    } else {
                        b.style.opacity = '0.5';
                        b.style.transform = 'none';
                        b.style.boxShadow = 'none';
                    }
                });
                
                // Show instruction
                const waveformEl = document.getElementById('waveform');
                if (waveformEl) {
                    waveformEl.title = 'Click on the waveform to add your ' + 
                        (selectedQuestionType === 'open' ? 'Open-Ended' :
                         selectedQuestionType === 'mc' ? 'Multiple Choice' :
                         selectedQuestionType === 'tf' ? 'True/False' :
                         'Matching') + ' question';
                }
            });
        });
    }, 500);
});

// Kept so older calls don't break; clicks are now handled by wavesurfer's own 'click' event
function setupWaveformClickHandler() {}

// Clicking the waveform in question mode opens an editor for that exact moment
function handleWaveformQuestionClick(timestamp) {
    if (!selectedQuestionType) {
        const hint = document.getElementById('questionTypeSelector');
        if (hint) { hint.style.outline = '3px solid #f44336'; setTimeout(() => hint.style.outline = '', 1200); }
        alert('Pick a question type first (Open-Ended, Multiple Choice, True/False or Matching), then click the waveform.');
        return;
    }
    if (wavesurfer) { try { wavesurfer.pause(); wavesurfer.setTime(timestamp); } catch (e) {} }
    openWaveformQuestionEditor(selectedQuestionType, timestamp);
}

function openWaveformQuestionEditor(qType, timestamp) {
    closeWaveformQuestionEditor(false);

    // Build the row with the normal builder, then show it in a popup until you click Add
    addQuestionRow(qType, timestamp);
    const list = document.getElementById('questionsBuilderList');
    const row = list.lastElementChild;
    if (!row) return;

    const overlay = document.createElement('div');
    overlay.id = 'waveQEditor';
    overlay.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.45); z-index:5000; display:flex; align-items:center; justify-content:center; padding:16px;';
    overlay.innerHTML = `
        <div style="background:#fff; border-radius:10px; width:min(720px, 100%); max-height:90vh; overflow:auto; padding:18px; box-shadow:0 10px 30px rgba(0,0,0,0.3);">
            <h3 style="margin:0 0 4px 0;">Add ${getQuestionTypeLabel(qType)} question at ${formatTime(timestamp)}</h3>
            <p style="margin:0 0 12px 0; font-size:0.85rem; color:#666;">Type the prompt${qType === 'mc' ? ', fill in the choices and mark the correct one' : qType === 'tf' ? ' and mark the correct answer' : qType === 'match' ? ' and the matching pairs' : ''}. You can fine-tune the time (in seconds) too.</p>
            <div id="waveQEditorSlot"></div>
            <div style="display:flex; gap:10px; justify-content:flex-end; margin-top:12px;">
                <button type="button" class="danger-btn" id="waveQCancel">Cancel</button>
                <button type="button" class="action-btn" id="waveQAdd" style="background:#1e8e3e;">✔ Add Question</button>
            </div>
        </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#waveQEditorSlot').appendChild(row);
    // The row's own X button would leave an empty popup, so hide it while editing
    const xBtn = row.querySelector('.danger-btn'); if (xBtn) xBtn.style.display = 'none';

    overlay._row = row;
    overlay.querySelector('#waveQCancel').onclick = () => closeWaveformQuestionEditor(false);
    overlay.querySelector('#waveQAdd').onclick = () => closeWaveformQuestionEditor(true);
    overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeWaveformQuestionEditor(false);
        if (e.key === 'Enter' && e.target.classList.contains('q-text')) closeWaveformQuestionEditor(true);
    });
    setTimeout(() => { const t = row.querySelector('.q-text'); if (t) t.focus(); }, 50);
}

function closeWaveformQuestionEditor(keep) {
    const overlay = document.getElementById('waveQEditor');
    if (!overlay) return;
    const row = overlay._row;
    if (keep && row) {
        const text = row.querySelector('.q-text');
        if (!text.value.trim()) { text.style.border = '2px solid #f44336'; text.focus(); return; }
        if (row.getAttribute('data-type') === 'mc') {
            const blank = ['a','b','c','d'].filter(k => !row.querySelector('.opt-' + k).value.trim());
            if (blank.length && !confirm(`Choice${blank.length > 1 ? 's' : ''} ${blank.join(', ').toUpperCase()} ${blank.length > 1 ? 'are' : 'is'} blank. Add anyway?`)) return;
        }
        const xBtn = row.querySelector('.danger-btn'); if (xBtn) xBtn.style.display = '';
        const list = document.getElementById('questionsBuilderList');
        list.appendChild(row);
        sortQuestionRowsByTime();
        row.style.transition = 'background 1s'; row.style.background = '#e8f5e9';
        setTimeout(() => { row.style.background = '#fff'; }, 1200);
    } else if (row) {
        row.remove();
    }
    overlay.remove();
    renderQuestionMarkers();
}

function sortQuestionRowsByTime() {
    const list = document.getElementById('questionsBuilderList');
    if (!list) return;
    Array.from(list.children)
        .sort((a, b) => (parseInt(a.querySelector('.q-time')?.value) || 0) - (parseInt(b.querySelector('.q-time')?.value) || 0))
        .forEach(r => list.appendChild(r));
}

// Blue pins on the waveform for every question, so you can see where they fall
function renderQuestionMarkers() {
    if (!regionsPlugin || !wavesurfer) return;
    const duration = wavesurfer.getDuration();
    if (!duration) return;
    regionsPlugin.getRegions().filter(r => String(r.id).startsWith('qmark-')).forEach(r => r.remove());
    document.querySelectorAll('#questionsBuilderList .question-row-item').forEach((row, i) => {
        const t = parseInt(row.querySelector('.q-time')?.value);
        if (isNaN(t) || t > duration) return;
        regionsPlugin.addRegion({
            id: 'qmark-' + i + '-' + Date.now(),
            start: t,
            content: '❓' + (i + 1),
            color: 'rgba(0, 121, 211, 0.9)',
            drag: false,
            resize: false
        });
    });
}

// Keep pins in sync when questions are typed, deleted or loaded for editing
document.addEventListener('DOMContentLoaded', () => {
    const list = document.getElementById('questionsBuilderList');
    if (!list) return;
    let pending = null;
    const refresh = () => { clearTimeout(pending); pending = setTimeout(renderQuestionMarkers, 250); };
    new MutationObserver(refresh).observe(list, { childList: true });
    list.addEventListener('input', (e) => { if (e.target.classList.contains('q-time')) refresh(); });
});

function getQuestionTypeLabel(type) {
    switch(type) {
        case 'open': return 'Open-Ended';
        case 'mc': return 'Multiple Choice';
        case 'tf': return 'True/False';
        case 'match': return 'Matching';
        default: return 'Question';
    }
}

function addQuestionAtTimestamp(qType, timestamp) {
    // Use existing addQuestionRow function but pre-fill timestamp
    if (typeof addQuestionRow === 'function') {
        addQuestionRow(qType, timestamp);
    } else {
        console.error('addQuestionRow function not found');
    }
}

// Add CSS animation for pulse effect
const style = document.createElement('style');
style.textContent = `
    @keyframes pulse {
        0% { transform: translate(-50%, -50%) scale(0); opacity: 1; }
        100% { transform: translate(-50%, -50%) scale(3); opacity: 0; }
    }
`;
document.head.appendChild(style);


// ================= FLAGS (teacher-only) =================
// Flags live in their own table (classcast_flags) that only teachers can read, so students never see them.
// Run classcast_flags.sql in Supabase once to create the table.

window.currentFlags = {};
window.flagsAvailable = true;
const flagKey = (email, qid) => String(email).toLowerCase() + '|' + qid;
function getFlag(email, qid) { return (window.currentFlags || {})[flagKey(email, qid)] || null; }

async function loadProgressFlags(assignId) {
    window.currentFlags = {};
    const { data, error } = await sb.from('classcast_flags').select('student_email, question_id, reason, source').eq('assignment_id', assignId);
    if (error) { window.flagsAvailable = false; console.warn('Flags not available (run classcast_flags.sql):', error.message); return; }
    window.flagsAvailable = true;
    (data || []).forEach(f => { window.currentFlags[flagKey(f.student_email, f.question_id)] = f; });
}

async function saveFlag(email, assignId, qid, reason, source) {
    const row = { assignment_id: assignId, question_id: qid, student_email: email, reason: reason || 'Flagged', source: source || 'teacher', created_by: userPerms.email };
    const { error } = await sb.from('classcast_flags').upsert(row, { onConflict: 'assignment_id,question_id,student_email' });
    if (error) throw error;
    window.currentFlags[flagKey(email, qid)] = row;
}

async function clearFlag(email, assignId, qid) {
    const { error } = await sb.from('classcast_flags').delete().eq('assignment_id', assignId).eq('question_id', qid).eq('student_email', email);
    if (error) throw error;
    delete window.currentFlags[flagKey(email, qid)];
}

function flagsSetupAlert() {
    alert("Flags aren't set up yet. In Supabase, open SQL Editor, paste in classcast_flags.sql, and click Run. Then reload ClassCast.");
}

window.toggleFlag = async function(email, assignId, qid) {
    if (!window.flagsAvailable) return flagsSetupAlert();
    try {
        const existing = getFlag(email, qid);
        if (existing) {
            if (!confirm(`Remove this flag?\n\n🚩 ${existing.reason || 'Flagged'}`)) return;
            await clearFlag(email, assignId, qid);
        } else {
            const reason = prompt('Why are you flagging this answer? (Only you see this.)', 'Possibly not the student\'s own work');
            if (reason === null) return;
            await saveFlag(email, assignId, qid, reason.trim() || 'Flagged', 'teacher');
        }
        renderProgressGrid();
    } catch (e) { alert('Flag did not save: ' + (e.message || e)); }
};

// Every written answer this student has given, across all assignments, with flags highlighted
window.openStudentHistory = async function(email) {
    const name = (window.currentRosterMap || {})[email] || email.split('@')[0];
    showAIModal(`<h3 style="margin-top:0;">📋 ${escapeHTML(name)}</h3><p>Loading written answers...</p>`, true);
    try {
        const { data: progress } = await sb.from('classcast_progress').select('assignment_id, student_answers').eq('student_email', email);
        const ids = [...new Set((progress || []).map(p => p.assignment_id))];
        if (!ids.length) { showAIModal(`<h3 style="margin-top:0;">📋 ${escapeHTML(name)}</h3><p>No answers yet.</p><div style="text-align:right;"><button class="action-btn" onclick="closeAIModal()">Close</button></div>`, true); return; }
        const [{ data: assigns }, { data: qs }, flagRes] = await Promise.all([
            sb.from('classcast_assignments').select('id, title, created_at').in('id', ids),
            sb.from('classcast_questions').select('id, assignment_id, question_text, question_type, trigger_second').in('assignment_id', ids),
            sb.from('classcast_flags').select('assignment_id, question_id, reason').eq('student_email', email)
        ]);
        const flags = {};
        ((flagRes && flagRes.data) || []).forEach(f => { flags[f.assignment_id + '|' + f.question_id] = f; });

        let total = 0, flagged = 0;
        const sections = (assigns || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(a => {
            const p = (progress || []).find(x => x.assignment_id === a.id);
            let answers = p ? p.student_answers : {};
            if (typeof answers === 'string') { try { answers = JSON.parse(answers || '{}'); } catch (e) { answers = {}; } }
            const openQs = (qs || []).filter(q => q.assignment_id === a.id && (q.question_type || 'open') === 'open').sort((x, y) => x.trigger_second - y.trigger_second);
            const rows = openQs.map(q => {
                const ans = (answers || {})[q.id];
                if (!ans || ans.answer === undefined || String(ans.answer).trim() === '') return '';
                total++;
                const f = flags[a.id + '|' + q.id];
                if (f) flagged++;
                const label = ans.isCorrect === true ? '✅ Full' : ans.isCorrect === 'partial' ? '🟡 Partial' : ans.isCorrect === false ? '❌ None' : '⏳ Not graded';
                return `<div style="border:1px solid ${f ? '#c62828' : '#e0e0e0'}; background:${f ? '#fff5f5' : '#fff'}; border-radius:8px; padding:10px; margin-bottom:8px;">
                    <div style="font-size:0.85rem; color:#555; margin-bottom:4px;">${escapeHTML(q.question_text)}</div>
                    <div style="font-size:0.92rem; margin-bottom:4px;">${escapeHTML(ans.answer)}</div>
                    <div style="font-size:0.8rem; color:#444;">${label}${f ? ` &nbsp; <b style="color:#c62828;">🚩 ${escapeHTML(f.reason || 'Flagged')}</b>` : ''}</div>
                </div>`;
            }).join('');
            return rows ? `<h4 style="margin:16px 0 6px 0;">${escapeHTML(a.title)} <span style="font-weight:normal; color:#888; font-size:0.8rem;">${new Date(a.created_at).toLocaleDateString()}</span></h4>${rows}` : '';
        }).join('');

        showAIModal(`<h3 style="margin:0 0 4px 0;">📋 ${escapeHTML(name)}: written answers</h3>
            <p style="margin:0 0 8px 0; color:#444;">${total} written answer${total === 1 ? '' : 's'}${flagged ? `, <b style="color:#c62828;">🚩 ${flagged} flagged</b>` : ', none flagged'}. Only you can see flags.</p>
            ${sections || '<p>No written answers yet.</p>'}
            <div style="text-align:right; margin-top:10px;"><button class="action-btn" onclick="closeAIModal()">Close</button></div>`, true);
    } catch (e) {
        showAIModal(`<p>Could not load answers: ${escapeHTML(e.message || e)}</p><div style="text-align:right;"><button class="action-btn" onclick="closeAIModal()">Close</button></div>`);
    }
};


// ================= AI GRADING (copy to Claude, paste results back, or one click) =================
// Only answer text goes into the prompt, numbered R1, R2... Names and emails never leave ClassCast.

function hasReleasedFeedback(prog) {
    let a = prog.student_answers;
    if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { return false; } }
    return Object.values(a || {}).some(x => x && x.feedback && x.feedbackReleased);
}

window.showStudentFeedback = async function(assignId) {
    const prog = (window._studentProgressCache || []).find(p => p.assignment_id === assignId);
    const assign = (window._studentAssignCache || []).find(a => a.id === assignId);
    if (!prog) return;
    let answers = prog.student_answers;
    if (typeof answers === 'string') { try { answers = JSON.parse(answers); } catch (e) { answers = {}; } }
    const { data: qs } = await sb.from('classcast_questions').select('id, question_text, question_type, trigger_second').eq('assignment_id', assignId).order('trigger_second');
    const items = (qs || []).filter(q => answers[q.id] && answers[q.id].feedback && answers[q.id].feedbackReleased).map((q, i) => {
        const a = answers[q.id];
        const label = a.isCorrect === true ? '✅ Full credit' : a.isCorrect === 'partial' ? '🟡 Partial credit' : a.isCorrect === false ? '❌ No credit' : '';
        return `<div style="border:1px solid #e0e0e0; border-radius:8px; padding:12px; margin-bottom:10px;">
            <div style="font-weight:bold; margin-bottom:6px;">${escapeHTML(q.question_text)}</div>
            <div style="font-size:0.9rem; color:#444; margin-bottom:6px;"><b>Your answer:</b> ${escapeHTML(Array.isArray(a.answer) ? a.answer.join(', ') : a.answer)}</div>
            <div style="font-size:0.85rem; margin-bottom:4px;">${label}</div>
            <div style="font-size:0.9rem; background:#f3e5f5; padding:8px; border-radius:6px;">💬 ${escapeHTML(a.feedback)}</div>
        </div>`;
    }).join('');
    showAIModal(`<h3 style="margin-top:0;">💬 Feedback: ${escapeHTML(assign ? assign.title : '')}</h3>${items || '<p>No feedback yet.</p>'}
        <div style="text-align:right;"><button class="action-btn" onclick="closeAIModal()">Close</button></div>`);
};

function showAIModal(innerHtml, wide) {
    closeAIModal();
    const ov = document.createElement('div');
    ov.id = 'aiGradeModal';
    ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:6000; display:flex; align-items:center; justify-content:center; padding:16px;';
    ov.innerHTML = `<div style="background:#fff; border-radius:10px; width:min(${wide ? 1000 : 700}px, 100%); max-height:92vh; overflow:auto; padding:20px; box-shadow:0 10px 30px rgba(0,0,0,0.3);">${innerHtml}</div>`;
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') closeAIModal(); });
    document.body.appendChild(ov);
    return ov;
}
window.closeAIModal = function() { const m = document.getElementById('aiGradeModal'); if (m) m.remove(); };

let aiGradeSession = null; // { qIndex, question, items: [{n, email, name, answer}], settings }

window.openAIGrader = function(qIndex) {
    const q = currentProgressQuestions[qIndex];
    if (!q) return;
    const saved = (() => { try { return JSON.parse(localStorage.getItem('aiRubric_' + q.id) || '{}'); } catch (e) { return {}; } })();
    showAIModal(`
        <h3 style="margin:0 0 4px 0;">🤖 AI Grade: Q${qIndex + 1}</h3>
        <p style="margin:0 0 14px 0; color:#444;">${escapeHTML(q.question_text)}</p>

        <label style="font-weight:bold;">Key points you're looking for</label>
        <textarea id="aiKeyPoints" rows="4" style="width:100%; padding:8px; margin:4px 0 12px 0; font-family:inherit;" placeholder="One per line, e.g.&#10;Colonists had no representatives in Parliament&#10;Taxes were passed without their consent">${escapeHTML(saved.keyPoints || '')}</textarea>

        <label style="font-weight:bold;">Sample answer (optional)</label>
        <textarea id="aiSample" rows="3" style="width:100%; padding:8px; margin:4px 0 12px 0; font-family:inherit;" placeholder="What a full-credit answer could look like">${escapeHTML(saved.sample || '')}</textarea>

        <label style="font-weight:bold;">How strict?</label>
        <div style="display:flex; gap:16px; flex-wrap:wrap; margin:6px 0 12px 0;">
            ${['lenient', 'standard', 'strict'].map(v => `<label style="cursor:pointer;"><input type="radio" name="aiStrict" value="${v}" ${(saved.strictness || 'standard') === v ? 'checked' : ''}> ${v === 'lenient' ? 'Lenient: main idea + real effort' : v === 'standard' ? 'Standard: most key points' : 'Strict: all key points, accurate'}</label>`).join('')}
        </div>

        <label style="cursor:pointer; display:block; margin-bottom:6px;"><input type="checkbox" id="aiOnlyUngraded" checked> Only answers that haven't been graded yet</label>
        <label style="cursor:pointer; display:block; margin-bottom:6px;${window.currentAssignTranscript ? '' : ' color:#999;'}"><input type="checkbox" id="aiUseTranscript" ${window.currentAssignTranscript && saved.useTranscript !== false ? 'checked' : ''} ${window.currentAssignTranscript ? '' : 'disabled'}> Include the transcript so Claude can check facts against the episode${window.currentAssignTranscript ? '' : ' (this assignment has no transcript)'}</label>
        <label style="cursor:pointer; display:block; margin-bottom:14px;"><input type="checkbox" id="aiFlagCheck" ${saved.flagCheck !== false ? 'checked' : ''}> 🚩 Flag answers that may not be the student's own work (only you see flags)</label>

        <div style="display:flex; gap:10px; justify-content:flex-end;">
            <button class="danger-btn" onclick="closeAIModal()">Cancel</button>
            <button class="action-btn" style="background:#6a1b9a;" onclick="buildAIPrompt(${qIndex})">Next: Build Prompt ▶</button>
        </div>`);
    setTimeout(() => document.getElementById('aiKeyPoints')?.focus(), 50);
};

function scrubForAI(text, name, email) {
    let t = String(text || '');
    if (email) t = t.split(email).join('[student]');
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]');
    if (name) name.split(/\s+/).filter(w => w.length >= 3).forEach(w => {
        t = t.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), '[name]');
    });
    return t;
}

window.buildAIPrompt = function(qIndex) {
    const q = currentProgressQuestions[qIndex];
    const keyPoints = document.getElementById('aiKeyPoints').value.trim();
    const sample = document.getElementById('aiSample').value.trim();
    const strictness = (document.querySelector('input[name="aiStrict"]:checked') || {}).value || 'standard';
    const onlyUngraded = document.getElementById('aiOnlyUngraded').checked;
    const useTranscript = !!(document.getElementById('aiUseTranscript') || {}).checked && !!window.currentAssignTranscript;
    const flagCheck = !!(document.getElementById('aiFlagCheck') || {}).checked;
    if (!keyPoints && !sample) return alert('Add key points, a sample answer, or both so Claude knows what to look for.');
    try { localStorage.setItem('aiRubric_' + q.id, JSON.stringify({ keyPoints, sample, strictness, useTranscript, flagCheck })); } catch (e) {}

    const items = [];
    currentProgressData.forEach(p => {
        let answers = typeof p.student_answers === 'string' ? JSON.parse(p.student_answers || '{}') : (p.student_answers || {});
        const a = answers[q.id];
        if (!a || a.answer === undefined || a.answer === null || String(a.answer).trim() === '') return;
        if (onlyUngraded && a.isCorrect !== null && a.isCorrect !== undefined) return;
        const name = (window.currentRosterMap || {})[p.student_email] || '';
        items.push({ email: p.student_email, assignId: p.assignment_id, name, answer: String(a.answer) });
    });
    if (items.length === 0) return alert(onlyUngraded ? 'Every answer to this question is already graded. Uncheck "Only answers that haven\'t been graded yet" to regrade.' : 'No answers to grade yet.');
    // Shuffle so response numbers don't follow roster order
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    items.forEach((it, i) => it.n = i + 1);

    const strictText = {
        lenient: 'LENIENT. Give full credit if the response shows the main idea and genuine effort, even if it is incomplete or imprecise. Give partial credit for a relevant attempt with a real misunderstanding. No credit only for blank, off-topic, or nonsense responses.',
        standard: 'STANDARD. Full credit if the response covers most of the key points accurately. Partial credit if it gets some key points or the general idea but misses important parts or has an error. No credit if it is inaccurate, off-topic, or too vague to show understanding.',
        strict: 'STRICT. Full credit only if the response covers all key points accurately and clearly. Partial credit if it covers at least one key point accurately. No credit otherwise.'
    }[strictness];

    const transcriptBlock = useTranscript
        ? `SOURCE TRANSCRIPT (what the students listened to; use it to check facts):\n<<<\n${String(window.currentAssignTranscript).trim()}\n>>>\n\n`
        : '';
    const flagBlock = flagCheck
        ? `\n\nFLAGS: Separately from credit, add "flag": "short reason, under 15 words" ONLY when a response shows signs it may not be the student's own work: vocabulary, structure or polish far beyond a typical 8th grader; facts, numbers or details that are not in ${useTranscript ? 'the transcript' : 'the source the class used'}; or long passages copied word-for-word from ${useTranscript ? 'the transcript' : 'the source'} instead of the student's own words. Do not flag an answer just because it is strong, and never let a flag change the credit. Leave "flag" out when there is no concern.`
        : '';

    const prompt = `You are helping an 8th grade Civics teacher grade short open-ended answers. Grade each student response independently.

QUESTION:
${q.question_text}

${keyPoints ? `KEY POINTS THE TEACHER IS LOOKING FOR:\n${keyPoints}\n\n` : ''}${sample ? `SAMPLE FULL-CREDIT ANSWER:\n${sample}\n\n` : ''}${transcriptBlock}GRADING STANDARD: ${strictText}

Ignore spelling, grammar and capitalization unless they make the meaning unclear. Judge the ideas, not the writing style.

FEEDBACK: For each response write one short sentence (under 25 words) addressed to the student ("You..."), at an 8th grade reading level. Be encouraging and specific: name what they got right or the key idea they missed. Students see this feedback, so never mention a flag or suspected cheating in it.${flagBlock}

STUDENT RESPONSES:
${items.map(it => `R${it.n}: ${scrubForAI(it.answer, it.name, it.email).replace(/\s+/g, ' ').trim()}`).join('\n')}

Reply with ONLY a JSON array inside one code block, one object per response, in order, nothing else:
\`\`\`json
[{"r": 1, "credit": "full", "feedback": "..."}${flagCheck ? `, {"r": 2, "credit": "partial", "feedback": "...", "flag": "..."}` : ''}]
\`\`\`
"credit" must be exactly "full", "partial", or "none".`;

    aiGradeSession = { qIndex, question: q, items, prompt, settings: { strictness, flagCheck } };

    showAIModal(`
        <div style="background:#e8f5e9; border:1px solid #a5d6a7; border-radius:8px; padding:12px; margin-bottom:16px; display:flex; gap:12px; align-items:center; flex-wrap:wrap;">
            <button class="action-btn" style="background:#1e8e3e; font-size:1rem;" id="aiAutoBtn" onclick="autoGradeWithClaude()">⚡ Grade automatically</button>
            <span style="font-size:0.85rem; color:#2e4d30;">Sends the ${items.length} answer${items.length === 1 ? '' : 's'} (no names or emails) to Claude and takes you straight to review. Or use the copy-and-paste steps below.</span>
        </div>

        <h3 style="margin:0 0 6px 0;">🤖 Step 1: Copy the prompt into Claude</h3>
        <p style="margin:0 0 10px 0; color:#444; font-size:0.9rem;">${items.length} answer${items.length === 1 ? '' : 's'}, numbered R1–R${items.length}. No names or emails are included.</p>
        <textarea id="aiPromptText" readonly rows="10" style="width:100%; font-family:monospace; font-size:0.8rem; padding:8px;">${escapeHTML(prompt)}</textarea>
        <div style="display:flex; gap:10px; margin:8px 0 18px 0; flex-wrap:wrap;">
            <button class="action-btn" style="background:#6a1b9a;" id="aiCopyBtn" onclick="copyAIPrompt()">📋 Copy Prompt</button>
            <a class="action-btn" href="https://claude.ai/new" target="_blank" rel="noopener" style="text-decoration:none; background:#d97757;">Open Claude ↗</a>
        </div>

        <h3 style="margin:0 0 6px 0;">Step 2: Paste Claude's reply here</h3>
        <textarea id="aiResultText" rows="7" style="width:100%; font-family:monospace; font-size:0.8rem; padding:8px;" placeholder="Paste Claude's whole reply. The JSON block is found automatically."></textarea>
        <div style="display:flex; gap:10px; justify-content:space-between; margin-top:10px;">
            <button class="danger-btn" onclick="openAIGrader(${qIndex})">◀ Back</button>
            <div style="display:flex; gap:10px;">
                <button class="danger-btn" onclick="closeAIModal()">Cancel</button>
                <button class="action-btn" style="background:#1e8e3e;" onclick="parseAIResults()">Next: Review Grades ▶</button>
            </div>
        </div>`, true);
};

window.copyAIPrompt = async function() {
    const ta = document.getElementById('aiPromptText');
    try { await navigator.clipboard.writeText(ta.value); }
    catch (e) { ta.removeAttribute('readonly'); ta.select(); document.execCommand('copy'); ta.setAttribute('readonly', ''); }
    const b = document.getElementById('aiCopyBtn'); if (b) { b.innerText = '✅ Copied!'; setTimeout(() => b.innerText = '📋 Copy Prompt', 1500); }
};

// One click: the Supabase Edge Function "classcast-ai-grade" sends the prompt to Claude and returns the reply.
// See classcast-ai-grade/index.ts for setup. If it isn't set up, copy and paste still works.
window.autoGradeWithClaude = async function() {
    const s = aiGradeSession; if (!s || !s.prompt) return;
    const btn = document.getElementById('aiAutoBtn');
    const reset = () => { if (btn) { btn.disabled = false; btn.innerText = '⚡ Grade automatically'; } };
    if (btn) { btn.disabled = true; btn.innerText = `⏳ Grading ${s.items.length} answers...`; }
    try {
        const { data, error } = await sb.functions.invoke('classcast-ai-grade', { body: { prompt: s.prompt } });
        if (error) {
            let msg = error.message || String(error);
            try { if (error.context && typeof error.context.json === 'function') { const b = await error.context.json(); if (b && (b.error || b.message)) msg = b.error || b.message; } } catch (e) {}
            throw new Error(msg);
        }
        if (!data || !data.text) throw new Error((data && data.error) || 'Claude sent back an empty reply.');
        if (data.stop === 'max_tokens') alert('Claude ran out of room before finishing, so some answers may be missing. They will stay ungraded; you can run AI Grade again for just those.');
        if (!document.getElementById('aiResultText')) return; // the panel was closed while waiting
        document.getElementById('aiResultText').value = data.text;
        parseAIResults();
    } catch (e) {
        reset();
        const msg = String(e.message || e);
        const notSetUp = /not found|404|failed to send|fetch/i.test(msg);
        alert(notSetUp
            ? "One-click grading isn't set up yet (the classcast-ai-grade function wasn't found).\n\nUse 📋 Copy Prompt and paste Claude's reply in Step 2 for now."
            : "Automatic grading didn't work: " + msg + "\n\nYou can still use 📋 Copy Prompt and paste Claude's reply in Step 2.");
    }
};

window.parseAIResults = function() {
    if (!aiGradeSession) return;
    const raw = document.getElementById('aiResultText').value;
    let arr = null;
    const block = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (block) { try { arr = JSON.parse(block[1].trim()); } catch (e) {} }
    if (!Array.isArray(arr)) {
        const start = raw.indexOf('['), end = raw.lastIndexOf(']');
        if (start !== -1 && end > start) { try { arr = JSON.parse(raw.slice(start, end + 1)); } catch (e) {} }
    }
    if (!Array.isArray(arr)) return alert("Couldn't find the results in what you pasted. Make sure you copied Claude's whole reply, including the part in [ square brackets ].");

    const byN = {};
    arr.forEach(o => { const n = parseInt(String(o.r ?? o.R ?? o.response ?? '').replace(/\D/g, '')); if (n) byN[n] = o; });
    const missing = aiGradeSession.items.filter(it => !byN[it.n]).map(it => 'R' + it.n);

    const rows = aiGradeSession.items.map(it => {
        const o = byN[it.n] || {};
        const c = String(o.credit || '').toLowerCase();
        const credit = c.startsWith('full') ? 'full' : c.startsWith('part') ? 'partial' : c.startsWith('no') || c === '0' ? 'none' : '';
        it.suggested = credit; it.feedback = String(o.feedback || '');
        const existingFlag = getFlag(it.email, aiGradeSession.question.id);
        it.hadFlag = !!existingFlag;
        it.flag = o.flag ? String(o.flag).trim() : (existingFlag ? (existingFlag.reason || 'Flagged') : '');
        const nm = it.name || it.email.split('@')[0];
        return `<tr data-n="${it.n}" style="${it.flag ? 'background:#fff5f5;' : ''}">
            <td style="padding:6px; vertical-align:top; white-space:nowrap;"><b>${escapeHTML(nm)}</b><div style="font-size:0.7rem; color:#999;">R${it.n}</div></td>
            <td style="padding:6px; vertical-align:top; font-size:0.85rem; max-width:320px;">${escapeHTML(it.answer)}</td>
            <td style="padding:6px; vertical-align:top; min-width:150px;">
                <label style="cursor:pointer; font-size:0.85rem; white-space:nowrap;"><input type="checkbox" class="ai-flag" ${it.flag ? 'checked' : ''} onchange="this.closest('tr').style.background = this.checked ? '#fff5f5' : ''"> 🚩 Flag</label>
                <input type="text" class="ai-flag-reason" value="${escapeHTML(it.flag)}" placeholder="Reason (only you see this)" style="width:100%; font-size:0.75rem; margin-top:4px; padding:3px;">
            </td>
            <td style="padding:6px; vertical-align:top;">
                <select class="ai-credit" style="padding:4px;">
                    <option value="" ${credit === '' ? 'selected' : ''}>— skip —</option>
                    <option value="full" ${credit === 'full' ? 'selected' : ''}>✅ Full</option>
                    <option value="partial" ${credit === 'partial' ? 'selected' : ''}>🟡 Partial</option>
                    <option value="none" ${credit === 'none' ? 'selected' : ''}>❌ None</option>
                </select>
            </td>
            <td style="padding:6px; vertical-align:top;"><textarea class="ai-fb" rows="2" style="width:100%; min-width:220px; font-size:0.8rem; font-family:inherit;">${escapeHTML(it.feedback)}</textarea></td>
        </tr>`;
    }).join('');

    const counts = { full: 0, partial: 0, none: 0 };
    aiGradeSession.items.forEach(it => { if (counts[it.suggested] !== undefined) counts[it.suggested]++; });
    const flaggedCount = aiGradeSession.items.filter(it => it.flag).length;

    showAIModal(`
        <h3 style="margin:0 0 6px 0;">🤖 Step 3: Review and approve</h3>
        <p style="margin:0 0 10px 0; font-size:0.9rem; color:#444;">Claude suggested <b>${counts.full}</b> full, <b>${counts.partial}</b> partial, <b>${counts.none}</b> none${flaggedCount ? `, and <b style="color:#c62828;">🚩 ${flaggedCount} flagged</b>` : ''}. Change anything you disagree with. Nothing is saved until you click Approve. Students see the feedback after you approve. Flags are only for you.</p>
        ${missing.length ? `<p style="color:#c62828; font-size:0.85rem;">⚠️ No result for ${missing.join(', ')}. Those are set to "skip" and stay ungraded.</p>` : ''}
        ${flaggedCount && !window.flagsAvailable ? `<p style="color:#c62828; font-size:0.85rem;">⚠️ Flags can't be saved until you run classcast_flags.sql in Supabase. Grades will still save.</p>` : ''}
        <div style="overflow:auto; max-height:60vh; border:1px solid #ddd; border-radius:6px;">
            <table style="width:100%; border-collapse:collapse;">
                <thead><tr style="background:#f5f5f5; position:sticky; top:0;"><th style="padding:6px; text-align:left;">Student</th><th style="padding:6px; text-align:left;">Answer</th><th style="padding:6px; text-align:left;">🚩 Flag (only you)</th><th style="padding:6px; text-align:left;">Credit</th><th style="padding:6px; text-align:left;">Feedback (students see this)</th></tr></thead>
                <tbody id="aiReviewBody">${rows}</tbody>
            </table>
        </div>
        <div style="display:flex; gap:10px; justify-content:space-between; margin-top:12px;">
            <button class="danger-btn" onclick="buildAIPromptBack()">◀ Back</button>
            <div style="display:flex; gap:10px;">
                <button class="danger-btn" onclick="closeAIModal()">Cancel</button>
                <button class="action-btn" id="aiApproveBtn" style="background:#1e8e3e;" onclick="approveAIGrades()">✔ Approve & Save</button>
            </div>
        </div>`, true);
};

window.buildAIPromptBack = function() {
    // Re-open step 2 with the same numbering, so a re-paste still matches
    const s = aiGradeSession; if (!s) return;
    const keep = s.items;
    openAIGrader(s.qIndex);
};

window.approveAIGrades = async function() {
    const s = aiGradeSession; if (!s) return;
    const btn = document.getElementById('aiApproveBtn'); btn.disabled = true; btn.innerText = 'Saving...';
    const decisions = [];
    const flagChanges = [];
    document.querySelectorAll('#aiReviewBody tr').forEach(tr => {
        const n = parseInt(tr.dataset.n);
        const credit = tr.querySelector('.ai-credit').value;
        const feedback = tr.querySelector('.ai-fb').value.trim();
        const flagOn = tr.querySelector('.ai-flag')?.checked;
        const flagReason = (tr.querySelector('.ai-flag-reason')?.value || '').trim();
        const it = s.items.find(x => x.n === n);
        if (!it) return;
        if (credit) decisions.push({ it, credit, feedback });
        if (flagOn) flagChanges.push({ it, on: true, reason: flagReason || 'Flagged during AI grading' });
        else if (it.hadFlag) flagChanges.push({ it, on: false });
    });
    if (!decisions.length && !flagChanges.length) { btn.disabled = false; btn.innerText = '✔ Approve & Save'; return alert('Nothing to save. Every row is set to skip.'); }

    // Flags first (teacher-only table)
    let flagsSaved = 0; const flagFailed = [];
    if (flagChanges.length && window.flagsAvailable) {
        for (const f of flagChanges) {
            try {
                if (f.on) await saveFlag(f.it.email, f.it.assignId, s.question.id, f.reason, 'ai');
                else await clearFlag(f.it.email, f.it.assignId, s.question.id);
                flagsSaved++;
            } catch (e) { flagFailed.push(f.it.name || f.it.email); }
        }
    }
    const flagsSkipped = flagChanges.length && !window.flagsAvailable;

    let saved = 0; const failed = [];
    for (const d of decisions) {
        const pRow = currentProgressData.find(p => p.student_email === d.it.email && p.assignment_id === d.it.assignId);
        if (!pRow) { failed.push(d.it.name || d.it.email); continue; }
        // Re-read the latest row so a student still working doesn't lose newer answers
        const { data: fresh } = await sb.from('classcast_progress').select('student_answers').eq('student_email', d.it.email).eq('assignment_id', d.it.assignId).single();
        let answers = fresh ? fresh.student_answers : pRow.student_answers;
        if (typeof answers === 'string') { try { answers = JSON.parse(answers || '{}'); } catch (e) { answers = {}; } }
        answers = answers || {};
        const qid = s.question.id;
        if (!answers[qid]) answers[qid] = { answer: d.it.answer, type: 'open' };
        answers[qid].isCorrect = d.credit === 'full' ? true : d.credit === 'partial' ? 'partial' : false;
        answers[qid].credit = d.credit === 'full' ? 1 : d.credit === 'partial' ? 0.5 : 0;
        answers[qid].feedback = d.feedback;
        answers[qid].feedbackReleased = !!d.feedback;
        answers[qid].gradedBy = 'ai-reviewed';
        const { error } = await sb.from('classcast_progress').update({ student_answers: answers }).eq('student_email', d.it.email).eq('assignment_id', d.it.assignId);
        if (error) failed.push(d.it.name || d.it.email); else { pRow.student_answers = answers; saved++; }
    }
    closeAIModal();
    aiGradeSession = null;
    renderProgressGrid();
    alert(`Saved ${saved} grade${saved === 1 ? '' : 's'}.`
        + (failed.length ? `\n\nCould not save: ${failed.join(', ')}` : '')
        + (flagsSaved ? `\n🚩 Updated ${flagsSaved} flag${flagsSaved === 1 ? '' : 's'}. Click a student's name to see all their written answers.` : '')
        + (flagFailed.length ? `\n\nFlags did not save for: ${flagFailed.join(', ')}` : '')
        + (flagsSkipped ? `\n\n⚠️ Flags were not saved because the flags table isn't set up. Run classcast_flags.sql in Supabase.` : ''));
};


// ================= LIVE SETTINGS, TEMPLATE LINKS =================
// Changes ONLY this one setting. Questions, audio and student progress are untouched.
window.toggleAssignmentSetting = async function(id, field, value) {
    if (!['allow_speed', 'allow_skip_ahead'].includes(field)) return;
    const { error } = await sb.from('classcast_assignments').update({ [field]: value }).eq('id', id);
    if (error) return alert("Could not change the setting: " + error.message);
    loadTeacherAssignments();
};

function templateLinkFor(id) {
    return location.origin + location.pathname + '?template=' + encodeURIComponent(id);
}
window.copyTemplateLink = async function(id) {
    const url = templateLinkFor(id);
    try { await navigator.clipboard.writeText(url); alert("Template link copied:\n\n" + url + "\n\nPaste it into your plans. Opening it (signed in as a teacher) makes a fresh draft copy, ready to assign."); }
    catch (e) { prompt("Copy this template link:", url); }
};

// Opening ...ClassCast/?template=ID as a teacher makes a fresh draft from that template
async function handleTemplateLinkOnLoad() {
    const params = new URLSearchParams(location.search);
    const tId = params.get('template');
    if (!tId) return;
    history.replaceState(null, '', location.pathname); // so a refresh doesn't copy it again
    if (!userPerms.isTeacher) return alert("That's a teacher template link. Sign in with a teacher account to use it.");
    const { data: t } = await sb.from('classcast_assignments').select('id, title').eq('id', tId).maybeSingle();
    if (!t) return alert("That template couldn't be found. It may have been deleted.");
    if (!confirm(`Make a new draft from the template "${t.title}"?\n\nYou'll pick this year's classes and dates, then publish.`)) return;
    if (typeof window.switchAdminPanel === 'function') { try { window.switchAdminPanel('admin-assignments'); } catch (e) {} }
    await copyAssignment(t.id);
}
(function waitForTeacherThenHandleTemplate() {
    if (!new URLSearchParams(location.search).get('template')) return;
    let tries = 0;
    const iv = setInterval(() => {
        tries++;
        if (sb && currentUser && (userPerms.isTeacher || tries > 40)) { clearInterval(iv); handleTemplateLinkOnLoad(); }
        if (tries > 60) clearInterval(iv);
    }, 250);
})();


// ================= ACTIONS COLUMN STYLES & MENU =================
window.ccCloseMenus = function(except) {
    document.querySelectorAll('details.cc-more[open]').forEach(d => { if (d !== except) d.removeAttribute('open'); });
};
document.addEventListener('click', (e) => {
    const inside = e.target.closest && e.target.closest('details.cc-more');
    ccCloseMenus(inside || null);
});
(function injectActionStyles() {
    if (document.getElementById('cc-action-styles')) return;
    const st = document.createElement('style');
    st.id = 'cc-action-styles';
    st.textContent = `
        .cc-actions { display:flex; flex-direction:column; gap:8px; min-width:260px; }
        .cc-row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
        .cc-btn { border:none; border-radius:6px; padding:6px 10px; font-size:0.85rem; font-weight:600; cursor:pointer; color:#fff; line-height:1.2; list-style:none; user-select:none; }
        .cc-btn:hover { filter:brightness(0.93); }
        .cc-btn-green { background:#2e7d32; } .cc-btn-orange { background:#ef6c00; }
        .cc-btn-plain { background:#fff; color:#333; border:1px solid #ccc; }
        .cc-more { position:relative; }
        .cc-more > summary::-webkit-details-marker { display:none; }
        .cc-more > summary { display:inline-block; }
        .cc-menu { position:absolute; right:0; top:calc(100% + 4px); z-index:50; background:#fff; border:1px solid #ddd; border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,0.15); padding:6px; min-width:240px; }
        .cc-menu-item { display:block; width:100%; text-align:left; background:none; border:none; padding:8px 10px; border-radius:6px; cursor:pointer; font-size:0.9rem; color:#222; }
        .cc-menu-item small { display:block; color:#777; font-size:0.75rem; margin-top:2px; }
        .cc-menu-item:hover { background:#f1f3f4; }
        .cc-menu-item.cc-danger { color:#c62828; }
        .cc-menu-item.cc-danger:hover { background:#ffebee; }
        .cc-menu-sep { height:1px; background:#eee; margin:4px 2px; }
        .cc-settings { font-size:0.8rem; color:#555; gap:14px; }
        .cc-mini { display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-weight:normal; margin:0; }
        .cc-mini input { display:none; }
        .cc-track { width:30px; height:16px; border-radius:16px; background:#bbb; position:relative; transition:background .15s; flex-shrink:0; }
        .cc-track::after { content:''; position:absolute; top:2px; left:2px; width:12px; height:12px; border-radius:50%; background:#fff; transition:left .15s; }
        .cc-mini input:checked + .cc-track { background:#00897b; }
        .cc-mini input:checked + .cc-track::after { left:16px; }
    `;
    document.head.appendChild(st);
})();
