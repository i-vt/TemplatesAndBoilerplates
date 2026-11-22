// Random friendly username generator.
const ADJECTIVES = ["Happy", "Cool", "Super", "Fast", "Neon", "Cyber", "Mega", "Hyper", "Ultra", "Wild"];
const NOUNS = ["Panda", "Fox", "Wolf", "Tiger", "Bear", "Eagle", "Falcon", "Otter", "Dragon", "Shark"];

function generateUsername() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${adj}${noun}${Math.floor(Math.random() * 100)}`;
}

module.exports = { generateUsername };
