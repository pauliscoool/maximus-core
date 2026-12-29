import axios from 'axios';
import dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.BIBLE_API_KEY;
const BIBLE_ID = process.env.BIBLE_ID || 'de4e12af7f28f599-02';

const VERSES = [
  'PRO.3.5-PRO.3.6',
  'PSA.23.1',
  'PHP.4.13',
  'JER.29.11',
  'ISA.40.31',
  'MAT.6.33',
  'ROM.8.28',
  'PSA.46.1',
  'HEB.11.1',
  'GAL.5.22-GAL.5.23',
  'EPH.6.10',
  'PHP.4.6-PHP.4.7',
  'PSA.118.24',
  'MAT.5.16',
  'COL.3.23',
  'PRO.16.3',
  'ROM.12.2',
  'JOS.1.9',
  '1CO.10.31',
  'PSA.37.4',
  '2TI.1.7',
  'ISA.41.10',
  'MAT.11.28-MAT.11.30',
  'PSA.121.1-PSA.121.2',
  'ROM.15.13',
  'EPH.2.10',
  '1PE.5.7',
  'PSA.1.1-PSA.1.3',
  'PRO.4.23',
  'MAT.28.19-MAT.28.20',
];

async function fetchDailyVerse() {
  const dayIndex = Math.floor(Date.now() / 86400000) % VERSES.length;
  const verseId = VERSES[dayIndex];

  try {
    const response = await axios.get(
      `https://api.scripture.api.bible/v1/bibles/${BIBLE_ID}/passages/${verseId}`,
      {
        headers: { 'api-key': API_KEY },
        params: { 'content-type': 'text', 'include-verse-numbers': false },
      }
    );

    const data = response.data.data;
    const text = data.content.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const reference = data.reference;

    return { text, reference };
  } catch (err) {
    console.error('Bible API error:', err.message);
    return {
      text: 'Trust in the LORD with all your heart and lean not on your own understanding; in all your ways submit to him, and he will make your paths straight.',
      reference: 'Proverbs 3:5-6',
    };
  }
}

export { fetchDailyVerse };
