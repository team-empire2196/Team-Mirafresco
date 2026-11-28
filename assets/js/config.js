/*
 * ==========  TEAM SETTINGS — edit this file only  ==========
 * For the second team: copy the whole project, then change the values below
 * (team name, logo file, colours, logins, GitHub repo). Nothing else needs changing.
 *
 * IMPORTANT (honest note): these logins are only a SCREEN GATE. The site is static
 * (GitHub Pages), so anyone who opens the code or data/dashboard.json can read the data.
 */
window.APP_CONFIG = {
  teamName: 'Team Mirafresco',
  tagline: 'Together We Excel',
  logo: 'assets/img/logo.jpg',          // header, splash and page-change glow
  logoSmall: 'assets/img/logo-sm.jpg',

  // Colours: light sky-blue theme with royal magenta + purple accents.
  colors: {
    magenta: '#c2188f',   // royal magenta
    purple: '#6d28d9',    // purple
    violet: '#8b5cf6',
    sky: '#38bdf8',       // sky blue
    gold: '#f2b705'       // logo gold - small accents only (awards)
  },

  // Admin logins (see everything + Update Data). Add/remove lines as needed.
  admins: [
    { user: 'Mirafresco', pass: '0000' },
    { user: 'Team Sparrow', pass: 'Butterfly' }
  ],

  // Agent login: User = Genex ID (e.g. genex.nusrat9 or just nusrat9), common password below.
  agentPassword: '1234',
  allowEmployeeIdLogin: true,       // agents without a Genex ID in the Excel can use their Employee ID
  // Genex IDs that are NOT in the Excel (Day Wise CFS Tracker only lists some agents).
  // Format: 'EmployeeID': 'genex.loginid'
  extraGenexIds: {
    // '20310038': 'genex.hasib',
  },

  // Where "Update Data" publishes the new data (GitHub repository of this website).
  github: {
    owner: '',              // your GitHub username, e.g. 'mirafresco-team'
    repo: '',               // repository name, e.g. 'team-dashboard'
    branch: 'main',
    path: 'data/dashboard.json'
  },

  // Page-change animation
  transition: {
    logoGlowMs: 1000,       // logo glows in the middle of the screen for ~1 second
    sparrows: 25,           // number of sparrows
    slowMotion: true
  }
};
