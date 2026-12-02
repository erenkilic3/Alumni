/**
 * Google Gemini AI Service
 *
 * Powers smart alumni platform capabilities via Gemini REST API:
 * 1. Automatic Student-to-Alumni Mentor Matching based on department, skills, and goals
 * 2. Job Posting Summarization, Seniority Classification & Auto-Tagging
 *
 * Uses native fetch() against `generativelanguage.googleapis.com` with an intelligent
 * deterministic scoring/NLP fallback when GEMINI_API_KEY is not configured yet.
 */

class GeminiAiService {
  getConfig() {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
    return {
      apiKey,
      model,
      configured: Boolean(apiKey)
    };
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      provider: 'Google Gemini API',
      configured: cfg.configured,
      model: cfg.model,
      capabilities: ['Mentor Matching', 'Job Posting Summarizer & Auto-Tagging']
    };
  }

  /**
   * Call Gemini generateContent API expecting a JSON response
   * @param {string} prompt
   */
  async callGeminiJson(prompt) {
    const cfg = this.getConfig();
    if (!cfg.configured) return null;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json'
        }
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error?.message || `Gemini API returned HTTP ${res.status}`);
    }

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  }

  /**
   * Match a student with the best alumni mentors
   */
  async matchMentors({ department = '', skills = '', goals = '', alumniList = [] } = {}) {
    const studentSkills = Array.isArray(skills)
      ? skills.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : String(skills || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

    const mentors = alumniList.filter((a) => a.isMentor);
    const pool = mentors.length ? mentors : alumniList;

    if (!pool.length) {
      return { engine: 'none', matches: [] };
    }

    const cfg = this.getConfig();
    if (cfg.configured) {
      try {
        const prompt = [
          'You are an academic career & alumni mentorship advisor for AlumniSphere.',
          'Rank the top 3 best alumni mentors for this student and return ONLY valid JSON in the exact schema:',
          '{"matches":[{"alumniId":"string","matchScore":0-100,"reasoning":"string","suggestedQuestions":["string","string"]}]}',
          '',
          `Student Profile: Department="${department}", Skills="${studentSkills.join(', ')}", Career Goals="${goals}"`,
          '',
          'Available Alumni Mentors:',
          JSON.stringify(pool.map((a) => ({
            id: a.id,
            name: a.name,
            department: a.department,
            company: a.company,
            role: a.role,
            industry: a.industry,
            skills: a.skills,
            bio: a.bio
          })))
        ].join('\n');

        const aiResult = await this.callGeminiJson(prompt);
        if (aiResult && Array.isArray(aiResult.matches)) {
          const enriched = aiResult.matches
            .map((m) => {
              const mentor = pool.find((a) => String(a.id) === String(m.alumniId));
              if (!mentor) return null;
              return {
                alumniId: mentor.id,
                name: mentor.name,
                company: mentor.company,
                role: mentor.role,
                department: mentor.department,
                location: mentor.location,
                skills: mentor.skills,
                matchScore: Math.min(100, Math.max(1, Number(m.matchScore) || 85)),
                reasoning: m.reasoning || 'Strong alignment with student career goals.',
                suggestedQuestions: Array.isArray(m.suggestedQuestions) ? m.suggestedQuestions.slice(0, 3) : []
              };
            })
            .filter(Boolean);

          if (enriched.length) {
            return { engine: `gemini:${cfg.model}`, simulated: false, matches: enriched };
          }
        }
      } catch (err) {
        console.warn('⚠️ Gemini mentor matching failed, using deterministic fallback:', err.message);
      }
    }

    // Deterministic skill + department + goals scoring fallback
    const goalTokens = `${department} ${goals}`.toLowerCase().split(/\W+/).filter((w) => w.length > 2);

    const scored = pool.map((mentor) => {
      let score = 55;
      const reasons = [];

      if (department && mentor.department && mentor.department.toLowerCase().includes(department.toLowerCase())) {
        score += 22;
        reasons.push(`Shares your ${mentor.department} background`);
      }

      const mentorSkills = (mentor.skills || []).map((s) => String(s).toLowerCase());
      const sharedSkills = studentSkills.filter((sk) => mentorSkills.some((ms) => ms.includes(sk) || sk.includes(ms)));
      if (sharedSkills.length) {
        score += Math.min(20, sharedSkills.length * 10);
        reasons.push(`Direct skill overlap in ${sharedSkills.join(', ')}`);
      }

      const haystack = `${mentor.role} ${mentor.company} ${mentor.industry} ${mentor.bio}`.toLowerCase();
      const matchedGoals = goalTokens.filter((tok) => haystack.includes(tok));
      if (matchedGoals.length) {
        score += Math.min(12, matchedGoals.length * 4);
        reasons.push(`Industry experience aligned with ${matchedGoals.slice(0, 3).join(', ')}`);
      }

      if (!reasons.length) {
        reasons.push(`Active alumni mentor at ${mentor.company} (${mentor.role})`);
      }

      return {
        alumniId: mentor.id,
        name: mentor.name,
        company: mentor.company,
        role: mentor.role,
        department: mentor.department,
        location: mentor.location,
        skills: mentor.skills,
        matchScore: Math.min(99, score),
        reasoning: reasons.join('. ') + '.',
        suggestedQuestions: [
          `How did your transition from ${mentor.department} to ${mentor.role} at ${mentor.company} unfold?`,
          `Which skills should I prioritize before applying to roles in ${mentor.industry || 'your field'}?`
        ]
      };
    });

    scored.sort((a, b) => b.matchScore - a.matchScore);

    return {
      engine: 'deterministic-fallback',
      simulated: true,
      note: 'Configure GEMINI_API_KEY in .env to upgrade mentor matching to live Google Gemini AI reasoning.',
      matches: scored.slice(0, 3)
    };
  }

  /**
   * Summarize a job posting and generate structured career tags
   */
  async summarizeAndTagJob({ title = '', company = '', description = '', location = '', type = '' } = {}) {
    if (!title && !description) {
      const err = new Error('Job title or description is required.');
      err.statusCode = 400;
      throw err;
    }

    const cfg = this.getConfig();
    if (cfg.configured) {
      try {
        const prompt = [
          'Analyze this university alumni job posting and return ONLY valid JSON in the exact schema:',
          '{"summary":"2-sentence crisp summary","seniority":"Intern|Junior|Mid-Level|Senior|Lead","tags":["tag1","tag2","tag3","tag4","tag5"],"highlights":["bullet1","bullet2","bullet3"],"recommendedDepartments":["dept1","dept2"]}',
          '',
          `Title: ${title}`,
          `Company: ${company}`,
          `Location: ${location}`,
          `Employment Type: ${type}`,
          `Description: ${description}`
        ].join('\n');

        const aiResult = await this.callGeminiJson(prompt);
        if (aiResult && aiResult.summary) {
          return {
            engine: `gemini:${cfg.model}`,
            simulated: false,
            result: aiResult
          };
        }
      } catch (err) {
        console.warn('⚠️ Gemini job summarizer failed, using deterministic fallback:', err.message);
      }
    }

    // Deterministic keyword & NLP fallback
    const fullText = `${title} ${company} ${description} ${location} ${type}`;
    const lower = fullText.toLowerCase();

    const skillDictionary = [
      'JavaScript', 'TypeScript', 'Node.js', 'React', 'Python', 'Go', 'Java', 'C++',
      'Kubernetes', 'Docker', 'AWS', 'Cloud', 'SQL', 'PostgreSQL', 'AI', 'Machine Learning',
      'Product Management', 'Agile', 'Data Analytics', 'UX', 'Robotics', 'Embedded', 'Finance'
    ];
    const detectedTags = skillDictionary.filter((kw) => lower.includes(kw.toLowerCase()));
    if (type) detectedTags.push(type);
    if (location && lower.includes('remote')) detectedTags.push('Remote');

    let seniority = 'Mid-Level';
    if (/\b(intern|internship|staj)\b/i.test(fullText)) seniority = 'Intern';
    else if (/\b(junior|entry|graduate|new grad)\b/i.test(fullText)) seniority = 'Junior';
    else if (/\b(lead|principal|staff|architect|head)\b/i.test(fullText)) seniority = 'Lead';
    else if (/\b(senior|sr\.)\b/i.test(fullText)) seniority = 'Senior';

    const sentences = String(description || '')
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const summary = sentences.length
      ? sentences.slice(0, 2).join(' ')
      : `${company || 'An alumni partner'} is hiring a ${title || 'specialist'} (${type || 'Full-time'}) in ${location || 'a flexible location'}.`;

    const recommendedDepartments = [];
    if (/(software|node|react|python|cloud|kubernetes|backend|frontend|ai)/i.test(fullText)) {
      recommendedDepartments.push('Computer Engineering', 'Software Engineering');
    }
    if (/(embedded|firmware|robotics|hardware|c\+\+)/i.test(fullText)) {
      recommendedDepartments.push('Electrical & Electronics Engineering');
    }
    if (/(product|strategy|finance|consulting|agile|analytics)/i.test(fullText)) {
      recommendedDepartments.push('Industrial Engineering', 'Business Administration');
    }
    if (!recommendedDepartments.length) {
      recommendedDepartments.push('Computer Engineering', 'Industrial Engineering');
    }

    return {
      engine: 'deterministic-fallback',
      simulated: true,
      note: 'Configure GEMINI_API_KEY in .env to enable live Google Gemini AI summarization and tagging.',
      result: {
        summary,
        seniority,
        tags: [...new Set(detectedTags)].slice(0, 6),
        highlights: [
          `Role: ${title || 'Open Position'} (${seniority})`,
          `Organization: ${company || 'Alumni Network Partner'} — ${location || 'Flexible'}`,
          `Key focus: ${detectedTags.length ? detectedTags.slice(0, 4).join(', ') : 'Cross-functional team collaboration'}`
        ],
        recommendedDepartments: [...new Set(recommendedDepartments)]
      }
    };
  }
}

const geminiAiService = new GeminiAiService();

module.exports = geminiAiService;
module.exports.GeminiAiService = GeminiAiService;
