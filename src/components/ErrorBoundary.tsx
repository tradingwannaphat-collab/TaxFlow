import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'เกิดข้อผิดพลาดที่ไม่คาดคิด',
    };
  }

  componentDidCatch(error: Error) {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-lg font-semibold">เกิดข้อผิดพลาดในระบบ</h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              ระบบไม่สามารถแสดงผลหน้านี้ได้ชั่วคราว กรุณาลองรีเฟรชหน้าเว็บอีกครั้ง
              หากเกิดจากสิทธิ์การเข้าถึงข้อมูล กรุณาตรวจสอบบัญชี Google ที่เข้าสู่ระบบ
            </p>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 mb-6 text-xs font-mono text-slate-700 break-words max-h-40 overflow-auto">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1e3a5f] rounded-lg hover:bg-[#162d4a] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              รีโหลดหน้าเว็บ
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
