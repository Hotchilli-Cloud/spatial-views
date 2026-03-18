/**
 * Project API - Redis session-based demo storage
 *
 * Each visitor gets a unique session (stored in cookie)
 * Session data expires after 6 hours of inactivity
 * New sessions clone from the default demo project
 */

import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { v4 as uuidv4 } from 'uuid';
import { getSessionProject, setSessionProject, resetSession, getDefaultProject, setDefaultProject } from '@/lib/redis';
import demoProject from '@/config/demo-data.json';

const SESSION_COOKIE = 'sv_session';
const COOKIE_MAX_AGE = 6 * 60 * 60; // 6 hours

async function getOrCreateSession(): Promise<string> {
  const cookieStore = await cookies();
  let sessionId = cookieStore.get(SESSION_COOKIE)?.value;

  if (!sessionId) {
    sessionId = uuidv4();
  }

  return sessionId;
}

export async function GET(request: NextRequest) {
  try {
    const sessionId = await getOrCreateSession();

    // Try to get project from Redis session
    let project = await getSessionProject(sessionId);

    // If no Redis data, use local demo project
    if (!project) {
      project = demoProject;
      // Try to save to Redis for next time
      await setSessionProject(sessionId, project);
    }

    // Create response with session cookie
    const response = NextResponse.json(project);
    response.cookies.set(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE,
      path: '/',
    });

    return response;
  } catch (error) {
    console.error('Project GET error:', error);
    // Fallback to local demo if Redis fails
    return NextResponse.json(demoProject);
  }
}

export async function POST(request: NextRequest) {
  try {
    const sessionId = await getOrCreateSession();
    const project = await request.json();

    // Save to Redis session
    const saved = await setSessionProject(sessionId, project);

    // Create response with session cookie
    const response = NextResponse.json({
      success: saved,
      message: saved ? 'Project saved to session' : 'Project received (Redis unavailable)',
      projectName: project.name,
      viewCount: project.views?.length || 0,
      sessionId: sessionId.substring(0, 8) + '...',
    });

    response.cookies.set(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE,
      path: '/',
    });

    return response;
  } catch (error) {
    console.error('Project POST error:', error);
    return NextResponse.json({ error: 'Failed to save project' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const sessionId = await getOrCreateSession();

    // Reset session - will reload default on next GET
    await resetSession(sessionId);

    const response = NextResponse.json({
      success: true,
      message: 'Session reset - project will reload default on refresh',
    });

    return response;
  } catch (error) {
    console.error('Project DELETE error:', error);
    return NextResponse.json({ error: 'Failed to reset session' }, { status: 500 });
  }
}
