/**
 * GitHub REST API Integration Service
 *
 * Fetches public developer profiles, open-source repositories, star/fork metrics,
 * and programming language distributions for Alumni profiles.
 * Works immediately without a token (60 req/hr) and upgrades to 5,000 req/hr when GITHUB_TOKEN is set.
 */

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

class GitHubService {
  constructor() {
    this.cache = new Map();
  }

  getPublicConfig() {
    const token = (process.env.GITHUB_TOKEN || '').trim();
    return {
      provider: 'GitHub REST API',
      enabled: true,
      authenticated: Boolean(token),
      rateLimitTier: token ? '5,000 req/hr (authenticated)' : '60 req/hr (public)',
      endpoint: 'https://api.github.com'
    };
  }

  buildHeaders() {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AlumniSphere-Integration/1.0',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    const token = (process.env.GITHUB_TOKEN || '').trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * Fetch GitHub user profile, top repositories, and language stats
   * @param {string} rawUsername
   */
  async getUserPortfolio(rawUsername) {
    const username = String(rawUsername || '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').split('/')[0];
    if (!username || !/^[a-zA-Z0-9-]{1,39}$/.test(username)) {
      const err = new Error('Please provide a valid GitHub username.');
      err.statusCode = 400;
      throw err;
    }

    const cacheKey = username.toLowerCase();
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return { ...cached.data, cached: true };
    }

    const headers = this.buildHeaders();
    const [profileRes, reposRes] = await Promise.all([
      fetch(`https://api.github.com/users/${encodeURIComponent(username)}`, { headers }),
      fetch(`https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=15&type=owner`, { headers })
    ]);

    if (profileRes.status === 404) {
      const err = new Error(`GitHub user "${username}" was not found.`);
      err.statusCode = 404;
      throw err;
    }

    const profile = await profileRes.json().catch(() => ({}));
    if (!profileRes.ok) {
      const err = new Error(profile.message || `GitHub API returned HTTP ${profileRes.status}`);
      err.statusCode = profileRes.status;
      throw err;
    }

    const rawRepos = reposRes.ok ? await reposRes.json().catch(() => []) : [];
    const repos = Array.isArray(rawRepos) ? rawRepos : [];

    // Compute language distribution and aggregate repository metrics
    const languageCounts = {};
    let totalStars = 0;
    let totalForks = 0;

    repos.forEach((repo) => {
      totalStars += Number(repo.stargazers_count || 0);
      totalForks += Number(repo.forks_count || 0);
      if (repo.language) {
        languageCounts[repo.language] = (languageCounts[repo.language] || 0) + 1;
      }
    });

    const totalLangRepos = Object.values(languageCounts).reduce((a, b) => a + b, 0) || 1;
    const languages = Object.entries(languageCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        repoCount: count,
        percentage: Math.round((count / totalLangRepos) * 100)
      }));

    const topRepositories = repos
      .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
      .slice(0, 6)
      .map((repo) => ({
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description || 'No description provided.',
        htmlUrl: repo.html_url,
        language: repo.language || 'Mixed',
        stars: repo.stargazers_count || 0,
        forks: repo.forks_count || 0,
        topics: Array.isArray(repo.topics) ? repo.topics.slice(0, 5) : [],
        updatedAt: repo.updated_at
      }));

    const result = {
      username: profile.login,
      name: profile.name || profile.login,
      avatarUrl: profile.avatar_url,
      profileUrl: profile.html_url,
      bio: profile.bio || '',
      company: profile.company || '',
      location: profile.location || '',
      blog: profile.blog || '',
      stats: {
        publicRepos: profile.public_repos || 0,
        followers: profile.followers || 0,
        following: profile.following || 0,
        totalStars,
        totalForks
      },
      languages,
      topRepositories,
      cached: false
    };

    this.cache.set(cacheKey, { fetchedAt: Date.now(), data: result });
    return result;
  }
}

const gitHubService = new GitHubService();

module.exports = gitHubService;
module.exports.GitHubService = GitHubService;
