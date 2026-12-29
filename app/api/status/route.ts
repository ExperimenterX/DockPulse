import { NextResponse } from 'next/server';

export async function GET() {
  // In the hosted preview, browsers and cloud containers cannot read your laptop's OS user.
  // The standalone Go binary (dockpulse.exe) populates hostUser and hostName from os/user & os.Hostname().
  return NextResponse.json({
    dockerAvailable: false,
    hostUser: '',
    hostName: '',
  });
}
