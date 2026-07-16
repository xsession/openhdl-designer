#include <cstdlib>
#include <iostream>
int main(int argc,char**argv){
  // Stable native boundary: launch the local TypeScript service/UI now.
  // Replace this bootstrap with Cherry window creation after pinning a Cherry release.
#ifdef _WIN32
  std::system("start http://127.0.0.1:4300");
#else
  std::system("xdg-open http://127.0.0.1:4300 >/dev/null 2>&1 &");
#endif
  std::cout << "OpenHDL Cherry host bootstrap. Start `pnpm dev` first.\n";
  return 0;
}
