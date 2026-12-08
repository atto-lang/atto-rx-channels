#include <stdio.h>
unsigned protocol(unsigned,unsigned,unsigned);
int main(void){
    unsigned cap,v,a,n,e,total=0;
    while(scanf("%u%u%u%u%u",&cap,&v,&a,&n,&e)==5){
        unsigned actual=protocol(cap,v,a), expected=(n<<3)|e;
        if(actual!=expected){fprintf(stderr,"MISMATCH cap=%u state=%u action=%u expected=%u actual=%u\n",cap,v,a,expected,actual);return 42;}
        total++;
    }
    if(!feof(stdin)||total!=810){fprintf(stderr,"INVALID CORPUS count=%u\n",total);return 2;}
    printf("native C: %u edges passed\n",total);return 0;
}
