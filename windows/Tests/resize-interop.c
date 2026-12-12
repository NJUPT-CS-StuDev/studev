#include <stdint.h>
static intptr_t context=-2;
static int scenario, n, requests, width, height, dpi, flags;
void Init(int mode){scenario=mode; n=requests=flags=0;width=1280;height=880;dpi=120;}
int Requests(){return requests;}
int Context(){return context;}
int Flags(){return flags;}
intptr_t SetThreadDpiAwarenessContext(intptr_t ctx){
  intptr_t previous=context;context=ctx;return previous;
}
int GetWindowThreadProcessId(intptr_t handle,int *owner){*owner=(scenario==4?99:42);return 1;}
int GetDpiForWindow(intptr_t handle){return dpi;}
int SetWindowPos(intptr_t handle,intptr_t after,int x,int y,int w,int h,int f){
  ++requests;flags=f;
  if(scenario==5)return 0;
  width=w;height=h;
  return 1;
}
int GetWindowRect(intptr_t handle,int *bounds){
  // 1: accepted, but still old dimensions and then target; 2: initial exact followed by reset.
  // 3: WM_DPICHANGED concurrent with settling; 4: owner mismatch; 5: syscall failure.
  // 6: permanently clamped one pixel short; 7: DPI virtualization.
  bounds[0]=63;bounds[1]=-21;
  if(scenario==2&&requests==1&&n==2){width=1280;height=880;}
  if(scenario==3&&n==2)dpi=144;
  int w=width,h=height;
  if(scenario==1&&n<2){w=1280;h=880;}
  if(scenario==6&&requests>0)--w;
  if(scenario==7&&context!=-4){w=w*96/dpi;h=h*96/dpi;}
  bounds[2]=bounds[0]+w;bounds[3]=bounds[1]+h;
  n++;return 1;
}
