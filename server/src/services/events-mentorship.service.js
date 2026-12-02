/**
 * Events & Mentorship Scheduling Service
 *
 * Integrates:
 * 1. Google Calendar API (REST API insert when accessToken is provided + universal
 *    1-click "Add to Google Calendar" URL and downloadable .ics file).
 * 2. Zoom API (Server-to-Server OAuth meeting creation) & optional Calendly link fallback.
 */

const crypto = require('crypto');

class EventsMentorshipService {
  constructor() {
    this.events = [
      {
        id: 'evt_reunion_2026',
        title: 'Mezuniyet Buluşması 2026 (Annual Alumni Reunion)',
        description: 'Yıllık mezunlar buluşması, bölüm panelleri ve networking akşamı.',
        location: 'Üniversite Merkez Kampüs & Zoom',
        startTime: '2026-06-20T15:00:00Z',
        endTime: '2026-06-20T18:00:00Z',
        timeZone: 'Europe/Istanbul'
      },
      {
        id: 'evt_career_day_2026',
        title: 'Kariyer Günü & Mentorluk Zirvesi',
        description: 'Mezunlarla birebir CV inceleme, teknoloji sohbetleri ve iş fırsatları.',
        location: 'Mühendislik Konferans Salonu',
        startTime: '2026-05-15T10:00:00Z',
        endTime: '2026-05-15T14:00:00Z',
        timeZone: 'Europe/Istanbul'
      }
    ];
    this.meetings = [];
  }

  getPublicConfig() {
    const zoomAccountId = (process.env.ZOOM_ACCOUNT_ID || '').trim();
    const zoomClientId = (process.env.ZOOM_CLIENT_ID || '').trim();
    const zoomClientSecret = (process.env.ZOOM_CLIENT_SECRET || '').trim();
    const calendlyUrl = (process.env.CALENDLY_BOOKING_URL || '').trim();
    const gcalToken = (process.env.GOOGLE_CALENDAR_ACCESS_TOKEN || '').trim();

    return {
      googleCalendar: {
        provider: 'Google Calendar API',
        enabled: true,
        apiDirectInsertConfigured: Boolean(gcalToken),
        oneClickLinkEnabled: true
      },
      zoom: {
        provider: 'Zoom API (Server-to-Server OAuth)',
        configured: Boolean(zoomAccountId && zoomClientId && zoomClientSecret),
        calendlyFallbackUrl: calendlyUrl || null
      }
    };
  }

  formatGCalDate(isoDate) {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) {
      return new Date(Date.now() + 24 * 3600 * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    }
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  buildGoogleCalendarLink({ title, description = '', location = '', startTime, endTime }) {
    const dates = `${this.formatGCalDate(startTime)}/${this.formatGCalDate(endTime)}`;
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      dates,
      details: description,
      location
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  buildIcsContent({ id, title, description = '', location = '', startTime, endTime }) {
    const esc = (s) => String(s || '').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//AlumniSphere//Events//EN',
      'BEGIN:VEVENT',
      `UID:${id || `evt_${Date.now()}`}@alumnisphere.edu`,
      `DTSTAMP:${this.formatGCalDate(new Date().toISOString())}`,
      `DTSTART:${this.formatGCalDate(startTime)}`,
      `DTEND:${this.formatGCalDate(endTime)}`,
      `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc(description)}`,
      `LOCATION:${esc(location)}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      'DESCRIPTION:AlumniSphere Event Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
  }

  listEvents() {
    return this.events.map((evt) => ({
      ...evt,
      googleCalendarUrl: this.buildGoogleCalendarLink(evt)
    }));
  }

  /**
   * Create an AlumniSphere calendar event with 1-click Google Calendar link, .ics payload,
   * and optional direct Google Calendar REST API insertion.
   */
  async createCalendarEvent({
    title,
    description = '',
    location = 'Online / Campus',
    startTime,
    endTime,
    timeZone = 'Europe/Istanbul',
    attendees = [],
    accessToken
  } = {}) {
    if (!title || !String(title).trim()) {
      const err = new Error('Event title is required.');
      err.statusCode = 400;
      throw err;
    }

    const start = startTime ? new Date(startTime) : new Date(Date.now() + 24 * 3600 * 1000);
    const end = endTime ? new Date(endTime) : new Date(start.getTime() + 60 * 60 * 1000);

    const eventRecord = {
      id: `evt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      title: String(title).trim(),
      description: String(description || '').trim(),
      location: String(location || '').trim(),
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      timeZone
    };

    const googleCalendarUrl = this.buildGoogleCalendarLink(eventRecord);
    const icsContent = this.buildIcsContent(eventRecord);
    let googleApiResult = null;

    const oauthToken = (accessToken || process.env.GOOGLE_CALENDAR_ACCESS_TOKEN || '').trim();
    if (oauthToken) {
      const gcalPayload = {
        summary: eventRecord.title,
        description: eventRecord.description,
        location: eventRecord.location,
        start: { dateTime: eventRecord.startTime, timeZone },
        end: { dateTime: eventRecord.endTime, timeZone },
        attendees: Array.isArray(attendees)
          ? attendees.filter(Boolean).map((email) => ({ email: String(email).trim() }))
          : [],
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 24 * 60 },
            { method: 'popup', minutes: 30 }
          ]
        }
      };

      const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oauthToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(gcalPayload)
      });

      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        googleApiResult = {
          synced: true,
          eventId: body.id,
          htmlLink: body.htmlLink
        };
      } else {
        googleApiResult = {
          synced: false,
          error: body.error?.message || `Google Calendar API returned HTTP ${res.status}`
        };
      }
    }

    this.events.unshift(eventRecord);

    return {
      success: true,
      event: {
        ...eventRecord,
        googleCalendarUrl
      },
      icsContent,
      googleApiSync: googleApiResult || {
        synced: false,
        note: 'Using 1-click Google Calendar template URL & .ics export (provide GOOGLE_CALENDAR_ACCESS_TOKEN for server-side direct insert).'
      }
    };
  }

  /**
   * Create a mentorship video meeting via Zoom Server-to-Server OAuth API
   * (with Calendly / simulated meeting fallback when credentials are absent)
   */
  async createZoomMentorshipMeeting({
    topic,
    agenda = 'Student-Alumni 1:1 Mentorship Session',
    startTime,
    durationMinutes = 45,
    mentorName = 'Alumni Mentor',
    studentName = 'Student'
  } = {}) {
    const meetingTopic = String(topic || `Mentorship: ${mentorName} & ${studentName}`).trim();
    const startIso = startTime ? new Date(startTime).toISOString() : new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const duration = Math.max(15, Math.min(240, Number(durationMinutes) || 45));

    const accountId = (process.env.ZOOM_ACCOUNT_ID || '').trim();
    const clientId = (process.env.ZOOM_CLIENT_ID || '').trim();
    const clientSecret = (process.env.ZOOM_CLIENT_SECRET || '').trim();
    const calendlyUrl = (process.env.CALENDLY_BOOKING_URL || '').trim();

    if (!accountId || !clientId || !clientSecret) {
      const fakeId = String(Math.floor(80000000000 + Math.random() * 19999999999));
      const passcode = crypto.randomBytes(3).toString('hex');
      const joinUrl = calendlyUrl || `https://zoom.us/j/${fakeId}?pwd=${passcode}`;
      const record = {
        id: fakeId,
        provider: calendlyUrl ? 'Calendly Fallback' : 'Zoom API (Simulated)',
        simulated: !calendlyUrl,
        topic: meetingTopic,
        agenda,
        startTime: startIso,
        durationMinutes: duration,
        joinUrl,
        passcode,
        googleCalendarUrl: this.buildGoogleCalendarLink({
          title: meetingTopic,
          description: `${agenda}\nJoin link: ${joinUrl}`,
          location: joinUrl,
          startTime: startIso,
          endTime: new Date(new Date(startIso).getTime() + duration * 60 * 1000).toISOString()
        }),
        note: calendlyUrl
          ? 'Using configured CALENDLY_BOOKING_URL.'
          : 'Configure ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET in .env to generate live Zoom rooms.'
      };
      this.meetings.unshift(record);
      return { success: true, meeting: record };
    }

    // 1. Acquire Server-to-Server OAuth Token from Zoom
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokenRes = await fetch(
      `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(accountId)}`,
      {
        method: 'POST',
        headers: { Authorization: `Basic ${basicAuth}` }
      }
    );

    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      const err = new Error(tokenData.reason || tokenData.error || 'Failed to authenticate with Zoom Server-to-Server OAuth.');
      err.statusCode = 401;
      throw err;
    }

    // 2. Create Scheduled Zoom Meeting
    const meetingRes = await fetch('https://api.zoom.us/v2/users/me/meetings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: meetingTopic,
        type: 2, // Scheduled meeting
        start_time: startIso,
        duration,
        timezone: 'Europe/Istanbul',
        agenda,
        settings: {
          join_before_host: true,
          waiting_room: false,
          host_video: true,
          participant_video: true
        }
      })
    });

    const meetingData = await meetingRes.json().catch(() => ({}));
    if (!meetingRes.ok) {
      const err = new Error(meetingData.message || `Zoom API returned HTTP ${meetingRes.status}`);
      err.statusCode = meetingRes.status;
      throw err;
    }

    const record = {
      id: String(meetingData.id),
      provider: 'Zoom API (Live)',
      simulated: false,
      topic: meetingData.topic,
      agenda: meetingData.agenda || agenda,
      startTime: meetingData.start_time || startIso,
      durationMinutes: meetingData.duration || duration,
      joinUrl: meetingData.join_url,
      startUrl: meetingData.start_url,
      passcode: meetingData.password || '',
      googleCalendarUrl: this.buildGoogleCalendarLink({
        title: meetingData.topic,
        description: `${agenda}\nZoom Join URL: ${meetingData.join_url}`,
        location: meetingData.join_url,
        startTime: meetingData.start_time || startIso,
        endTime: new Date(new Date(meetingData.start_time || startIso).getTime() + duration * 60 * 1000).toISOString()
      })
    };

    this.meetings.unshift(record);
    return { success: true, meeting: record };
  }

  listMeetings() {
    return [...this.meetings];
  }
}

const eventsMentorshipService = new EventsMentorshipService();

module.exports = eventsMentorshipService;
module.exports.EventsMentorshipService = EventsMentorshipService;
