import NextAuth, { AuthOptions, User as NextAuthUser, Account, Profile } from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import FacebookProvider from 'next-auth/providers/facebook';
import CredentialsProvider from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { connectToMongoose } from '@/app/server/mongodb';
import User from '@/app/models/User';
import { JWT } from 'next-auth/jwt';
import { Session } from 'next-auth';
import { clubFilter, clubOf, DEFAULT_CLUB } from '@/app/lib/clubs';
import { isClubSlug } from '@/app/lib/tenant';
import { accountState, isSessionKey } from '@/app/lib/accountState.server';
import { clearSignInFailures, noteSignInFailure, signInLockedFor } from '@/app/lib/rateLimit';

// Extend the default session and JWT types
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      role?: string;
      mobile?: string;
      club?: string;
    }
  }
  
  interface User {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
    role?: string;
    mobile?: string;
    club?: string;
    /** The account's session key at sign-in (see lib/accountState.server.ts) */
    sessionKey?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: string;
    mobile?: string;
    userId?: string;
    club?: string;
    /** The account's session key this session was signed in with */
    sk?: string;
  }
}

/** Thrown inside the `jwt` callback to end a session (NextAuth then clears the cookie). */
const SESSION_ENDED = 'SESSION_ENDED';

// A sign-in field is only ever a short piece of text. The request body can be JSON, where a
// "mobile" could arrive as a database operator ({"$ne": ""}) and match every member: that once
// made the sign-in answer with the whole member list to anyone, without a password.
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

const signedIn = (user: any) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  mobile: user.mobile,
  role: user.role || 'customer',
  image: user.image || null,
  club: clubOf(user),
  sessionKey: user.sessionKey || '',
});

export const authOptions: AuthOptions = {
  providers: [
    // Conditionally add Google OAuth Provider only if credentials are available
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET 
      ? [GoogleProvider({
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        })] 
      : []
    ),
    
    // Conditionally add Facebook OAuth Provider only if credentials are available
    ...(process.env.FACEBOOK_CLIENT_ID && process.env.FACEBOOK_CLIENT_SECRET 
      ? [FacebookProvider({
          clientId: process.env.FACEBOOK_CLIENT_ID,
          clientSecret: process.env.FACEBOOK_CLIENT_SECRET,
        })] 
      : []
    ),
    
    // Custom Credentials Provider (Mobile + Password + Optional ChampID)
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        mobile: { label: 'Mobile Number', type: 'text' },
        password: { label: 'Password', type: 'password' },
        champId: { label: 'Champion ID (if multiple users)', type: 'text' },
        club: { label: 'Club', type: 'text' }
      },
      async authorize(credentials) {
        const mobile = text(credentials?.mobile, 40);
        const password = text(credentials?.password, 200);
        const champId = text(credentials?.champId, 40).trim();
        const wantedClub = text(credentials?.club, 40).toLowerCase();
        // Members log in to their own club, so the same mobile can exist in two clubs
        const club = isClubSlug(wantedClub) ? wantedClub : DEFAULT_CLUB;

        if (!mobile || !password) {
          throw new Error('Please enter mobile number and password');
        }

        // Ten wrong passwords for one mobile number close its sign-in for 15 minutes, whichever
        // addresses the tries come from (lib/rateLimit.ts)
        const account = `${club}|${mobile}`;
        const wait = signInLockedFor(account);
        if (wait) throw new Error(`Too many wrong passwords for this mobile number. Please wait ${wait} minute${wait === 1 ? '' : 's'} and try again.`);
        const wrongPassword = (message = 'Invalid password') => {
          noteSignInFailure(account);
          return new Error(message);
        };
        const signIn = (user: any) => {
          clearSignInFailures(account);
          return signedIn(user);
        };

        let users: any[];
        try {
          await connectToMongoose();
          users = await (User.find as any)({ mobile, ...clubFilter(club) }).select('+sessionKey');
        } catch (error: any) {
          console.error('Sign-in: the database could not be read:', error?.message);
          throw new Error('Authentication failed');
        }

        if (!users || users.length === 0) {
          throw new Error('No member with this mobile number in the selected club');
        }

        // A member chosen by ChampID (several accounts share this mobile)
        if (champId) {
          const selectedUser = users.find((u: any) => u.champId === champId);
          if (!selectedUser) throw new Error('Invalid Champion ID for this mobile number');
          if (!selectedUser.password) throw new Error('Please login using Google or Facebook');
          if (!(await bcrypt.compare(password, selectedUser.password))) throw wrongPassword();
          return signIn(selectedUser);
        }

        if (users.length === 1) {
          const user = users[0];
          if (!user.password) throw new Error('Please login using Google or Facebook');
          if (!(await bcrypt.compare(password, user.password))) throw wrongPassword();
          return signIn(user);
        }

        // Several accounts on one mobile (a family): the password decides which of them may be
        // named. Only the accounts it opens are offered — the names on a mobile number are not
        // handed to someone who merely knows the number.
        // Registration is open and a mobile is not unique, so someone could pile accounts onto a
        // number to slow its owner's sign-in down: at most 12 are tried, staff accounts and the
        // oldest first (a family's own accounts come before anything added later).
        const privileged = (u: any) => (u.role && u.role !== 'customer' ? 0 : 1);
        const candidates = [...users]
          .sort((a, b) => privileged(a) - privileged(b) || new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime())
          .slice(0, 12);
        const opened: any[] = [];
        for (const u of candidates) {
          if (u.password && (await bcrypt.compare(password, u.password))) opened.push(u);
        }
        if (opened.length === 0) {
          if (users.some((u: any) => u.password)) throw wrongPassword();
          throw new Error('Please login using Google or Facebook');
        }
        if (opened.length === 1) return signIn(opened[0]);
        throw new Error(`MULTIPLE_USERS:${JSON.stringify(opened.map((u: any) => ({ champId: u.champId, name: u.name, hasPassword: true })))}`);
      }
    })
  ],
  
  callbacks: {
    async signIn({ user, account, profile }: { user: NextAuthUser; account: Account | null; profile?: Profile }) {
      try {
        await connectToMongoose();
        
        // Handle OAuth providers (Google/Facebook) only if they exist
        if (account?.provider === 'google' || account?.provider === 'facebook') {
          // Check if user already exists
          let existingUser = await (User.findOne as any)({ email: user.email }).select('+sessionKey');
          
          if (!existingUser) {
            // Create new user for social login
            existingUser = new User({
              name: user.name,
              email: user.email,
              mobile: '', // Will be empty, user can update later
              role: 'customer', // Default role
              provider: account.provider,
              providerId: account.providerAccountId,
              image: user.image,
              emailVerified: true, // Social logins are pre-verified
            });
            await existingUser.save();
          } else {
            // Update existing user with social login info if not set
            if (!existingUser.provider) {
              existingUser.provider = account.provider;
              existingUser.providerId = account.providerAccountId;
              existingUser.image = user.image;
              await existingUser.save();
            }
          }
          
          // Update user object with role
          user.role = existingUser.role;
          user.mobile = existingUser.mobile;
          user.id = existingUser._id.toString();
          user.sessionKey = existingUser.sessionKey || '';
        }
        
        return true;
      } catch (error: any) {
        console.error('SignIn callback error:', error);
        return false;
      }
    },
    
    async jwt({ token, user, trigger, session }: { token: JWT; user?: NextAuthUser; account?: Account | null; trigger?: string; session?: any }) {
      // At sign-in: what the session starts with
      if (user) {
        token.role = user.role;
        token.mobile = user.mobile;
        token.userId = user.id;
        token.club = user.club || DEFAULT_CLUB;
        token.sk = user.sessionKey || '';
        return token;
      }
      // The device on which a member changes their own password is handed the new key by
      // /api/user/change-password and stays signed in; every other session of theirs ends.
      if (trigger === 'update' && isSessionKey(session?.sessionKey)) token.sk = session.sessionKey;

      // Every later read: is the account still there, with this session's key, and which role
      // does it have now? (The token alone would keep the role it was given for 30 days.)
      // A session that names no account cannot be checked at all, so it is not kept (every
      // sign-in has recorded the account for a long time; this only ends a forgotten old cookie).
      if (!token.userId) throw new Error(SESSION_ENDED);
      {
        let state;
        try {
          state = await accountState(token.userId);
        } catch (error: any) {
          // the database could not be asked: leave the session as it is rather than sign everyone out
          console.error('Session check: the database could not be read:', error?.message);
          return token;
        }
        if (!state || state.sessionKey !== (token.sk || '')) throw new Error(SESSION_ENDED);
        token.role = state.role;
      }
      return token;
    },
    
    async session({ session, token }: { session: Session; token: JWT }) {
      // Add role and mobile to session
      if (token) {
        session.user.role = token.role;
        session.user.mobile = token.mobile;
        session.user.club = token.club || DEFAULT_CLUB;
        if (token.userId) {
          session.user.id = token.userId;
        }
      }
      return session;
    }
  },
  
  pages: {
    signIn: '/auth/login',
    error: '/auth/error',
  },
  
  session: {
    strategy: 'jwt' as const,
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  
  secret: process.env.NEXTAUTH_SECRET,

  logger: {
    error(code: string, metadata: any) {
      const message = String(metadata?.message || metadata?.error?.message || metadata || '');
      if (code === 'JWT_SESSION_ERROR' && message.includes(SESSION_ENDED)) return; // a session we ended on purpose
      console.error(`[next-auth][error][${code}]`, message);
    },
    warn(code: string) {
      console.warn(`[next-auth][warn][${code}]`);
    },
    debug() {},
  },
};
