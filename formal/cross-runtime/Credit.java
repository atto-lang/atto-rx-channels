import java.nio.file.*;
public class Credit {
 static int step(int cap,int v,int a){
  boolean s=(v&1)!=0,r=(v&2)!=0,c=(v&4)!=0,p=(v&8)!=0,m=(v&16)!=0,f=(v&32)!=0,x=(v&64)!=0;
  int w=(v>>>7)&3,t=(v>>>9)&3,e=0;
  switch(a){
   case 0 -> {if(!s){s=true;e=1;}}
   case 1 -> {if(s&&!r&&!x&&t==0){r=c=true;e=1;}}
   case 2,3,4 -> {if(c&&!x&&!f&&w==0){c=false;w=a-1;f=a!=2;e=1;}}
   case 5 -> {if(r&&!p){p=true;e=1;}}
   case 6 -> {if(w!=0&&!m&&!x&&(cap>0||p)){m=true;e=2;}}
   case 7 -> {if(p&&(x||m)){e=x?6:w+2;t=x?3:w-1;r=c=p=m=false;w=0;}}
   case 8 -> {if(!x&&t==0){x=true;c=false;if(!m)w=0;e=1;}}
  }
  int n=(s?1:0)|(r?2:0)|(c?4:0)|(p?8:0)|(m?16:0)|(f?32:0)|(x?64:0)|(w<<7)|(t<<9);
  return (n<<3)|e;
 }
 public static void main(String[] args)throws Exception{int total=0;for(String line:Files.readAllLines(Path.of("vectors.txt"))){String[] v=line.split(" ");int[] b=new int[5];for(int i=0;i<5;i++)b[i]=Integer.parseInt(v[i]);if(step(b[0],b[1],b[2])!=((b[3]<<3)|b[4]))throw new AssertionError(line);total++;}if(total!=810)throw new AssertionError(total);System.out.println("Java: "+total+" edges passed");}
}
