// The FPGA pins page is pin_configurator's (web/fpga-pins.html with the pin tables of the devices). It needs no server of its
// own: ours hands out the folder. OPENHDL_PIN_CONFIGURATOR names it; else it is looked for beside this program.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export async function pinConfigurator(configured=process.env.OPENHDL_PIN_CONFIGURATOR):Promise<{web?:string;looked:string[]}>{
 const here=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
 const looked=[...new Set(configured?[path.resolve(configured)]:[path.resolve(here,'../pin_configurator'),path.resolve('../pin_configurator')])];
 for(const folder of looked)for(const web of [path.join(folder,'web'),folder])try{await fs.access(path.join(web,'fpga-pins.html'));return{web,looked}}catch{/* not here */}
 return{looked};
}
