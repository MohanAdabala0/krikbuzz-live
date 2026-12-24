import type { Team } from './types.js';

/** Invented teams and players, so nothing the app says is about a real person. */
const team = (name: string, short: string, players: string[]): Team => ({
  name, short, players,
  keeper: players[3]!,
  // The lower order bowls: six bowlers with four overs each can always cover 20.
  bowlers: players.slice(5),
});

export const TEAMS: readonly Team[] = [
  team('Hyderabad Comets', 'HYC', ['Arjun Velkar', 'Rohan Desikan', 'Kabir Anand', 'Dev Malhar', 'Ishaan Kolte', 'Nikhil Sarvan', 'Vikram Thole', 'Tariq Mirza', 'Suraj Benegal', 'Manav Pillarisetti', 'Yash Dhole']),
  team('Mumbai Mariners', 'MUM', ['Aarav Shinde', 'Neel Kanetkar', 'Parth Joglekar', 'Samar Bhosle', 'Varun Lokhande', 'Omkar Raste', 'Imran Qadri', 'Jay Mhatre', 'Ketan Wagle', 'Farhan Sayed', 'Rudra Palav']),
  team('Bengaluru Blaze', 'BLB', ['Karthik Hegde', 'Aditya Nayak', 'Pranav Udupa', 'Rahil Khan', 'Sanjay Gowda', 'Tejas Murthy', 'Anirudh Rao', 'Harsha Belur', 'Zaid Ahmed', 'Girish Poojary', 'Lokesh Naik']),
  team('Chennai Cyclones', 'CHC', ['Surya Raman', 'Vetri Selvan', 'Ashwath Mani', 'Dinesh Pandiyan', 'Gokul Arasu', 'Bala Murugan', 'Naveen Cheran', 'Irfan Basha', 'Prakash Vel', 'Saravanan Iyal', 'Mithran Kovai']),
];
