import mongoose, { Document, Schema } from 'mongoose';
import { COMPETITIONS, Competition, SPORT_KEYS, TournamentSport } from '../lib/tournamentSports';

export interface ITournament extends Document {
  name: string;
  sport: TournamentSport;
  type: 'singles' | 'doubles' | 'team';
  status: 'upcoming' | 'ongoing' | 'completed';
  description?: string;
  startDate: Date;
  endDate?: Date;
  maxParticipants: number;
  registrationDeadline: Date;
  venue: string;
  registrationFee?: number;
  prizePool?: number;
  rules?: string;
  categories?: string[];
  category?: string;
  format?: 'knockout' | 'league' | 'league_knockout';
  qualifiers?: number; // league_knockout: teams that go through to the knockout (2, 4 or 8)
  legs?: number; // league: 1 = play each team once, 2 = home and away
  competition?: Competition; // "Tournament type": open or inter-club (missing on older tournaments = open)
  // Registered categories that play one set of fixtures ("Under 11" = Under 10 + Under 11), as
  // chosen the last time fixtures were generated; empty = each category by itself
  fixtureGroups?: { name: string; categories: string[] }[];
  // Of those fixtures (by name), the ones drawn for boys and girls separately; empty = all mixed
  fixtureSeparate?: string[];
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const TournamentSchema = new Schema<ITournament>({
  name: {
    type: String,
    required: [true, 'Tournament name is required'],
    trim: true,
    maxlength: [100, 'Tournament name cannot exceed 100 characters']
  },
  sport: {
    type: String,
    required: [true, 'Sport type is required'],
    enum: {
      values: SPORT_KEYS,
      message: 'Sport must be one of: ' + SPORT_KEYS.join(', ')
    }
  },
  type: {
    type: String,
    required: [true, 'Tournament type is required'],
    enum: {
      values: ['singles', 'doubles', 'team'],
      message: 'Type must be singles, doubles, or team'
    }
  },
  status: {
    type: String,
    required: [true, 'Tournament status is required'],
    enum: {
      values: ['upcoming', 'ongoing', 'completed'],
      message: 'Status must be upcoming, ongoing, or completed'
    },
    default: 'upcoming'
  },
  description: {
    type: String,
    maxlength: [500, 'Description cannot exceed 500 characters']
  },
  startDate: {
    type: Date,
    required: [true, 'Start date is required']
  },
  endDate: {
    type: Date,
    validate: {
      validator: function(this: ITournament, value: Date) {
        return !value || value > this.startDate;
      },
      message: 'End date must be after start date'
    }
  },
  maxParticipants: {
    type: Number,
    required: [true, 'Maximum players is required'],
    min: [2, 'Minimum 2 players required'],
    max: [500, 'Maximum 500 players allowed']
  },
  registrationDeadline: {
    type: Date,
    required: [true, 'Registration deadline is required']
  },
  venue: {
    type: String,
    required: [true, 'Venue is required'],
    trim: true
  },
  registrationFee: {
    type: Number,
    min: [0, 'Registration fee cannot be negative'],
    default: 0
  },
  prizePool: {
    type: Number,
    min: [0, 'Prize pool cannot be negative']
  },
  rules: {
    type: String,
    maxlength: [2000, 'Rules cannot exceed 2000 characters']
  },
  categories: [{
    type: String,
    trim: true
  }],
  category: {
    type: String,
    trim: true,
    default: 'Open'
  },
  format: {
    type: String,
    enum: ['knockout', 'league', 'league_knockout'],
    default: 'knockout'
  },
  qualifiers: {
    type: Number,
    enum: [2, 4, 8],
    default: 4
  },
  legs: {
    type: Number,
    enum: [1, 2],
    default: 1
  },
  competition: {
    type: String,
    enum: COMPETITIONS
  },
  fixtureGroups: {
    type: [{
      _id: false,
      name: { type: String, trim: true },
      categories: [{ type: String, trim: true }]
    }],
    default: undefined
  },
  fixtureSeparate: {
    type: [{ type: String, trim: true }],
    default: undefined
  },
  createdBy: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Creator is required']
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for better query performance
TournamentSchema.index({ sport: 1, status: 1 });
TournamentSchema.index({ startDate: 1 });
TournamentSchema.index({ createdBy: 1 });

// Virtual for tournament duration
TournamentSchema.virtual('duration').get(function() {
  if (this.endDate) {
    return Math.ceil((this.endDate.getTime() - this.startDate.getTime()) / (1000 * 60 * 60 * 24));
  }
  return null;
});

// Delete cached model in development to pick up schema changes on hot reload
if (mongoose.models.Tournament) {
  delete (mongoose.models as any).Tournament;
}
export default mongoose.model<ITournament>('Tournament', TournamentSchema);