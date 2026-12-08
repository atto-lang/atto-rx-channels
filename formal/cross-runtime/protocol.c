/* Reference model only; not Atto compiler output. */
#define S 1
#define R 2
#define C 4
#define P 8
#define M 16
#define F 32
#define X 64
#define W 384
#define T 1536
unsigned protocol(unsigned cap, unsigned v, unsigned a) {
    unsigned n=v,e=0,w=(v>>7)&3;
    if(a==0 && !(v&S)){n=v|S;e=1;}
    else if(a==1 && (v&S) && !(v&(R|X|T))){n=v|R|C;e=1;}
    else if(a>=2 && a<=4 && (v&C) && !(v&(X|F|W))){n=(v&~C)|((a-1)<<7);if(a!=2)n|=F;e=1;}
    else if(a==5 && (v&R) && !(v&P)){n=v|P;e=1;}
    else if(a==6 && w && !(v&(M|X)) && (cap>0 || (v&P))){n=v|M;e=2;}
    else if(a==7 && (v&P)){
        if(v&X){n=(v&~(R|P|C|W|M|T))|(3<<9);e=6;}
        else if(v&M){n=(v&~(R|P|C|W|M|T))|((w-1)<<9);e=w+2;}
    } else if(a==8 && !(v&(X|T))){n=(v|X)&~C;if(!(v&M))n&=~W;e=1;}
    return (n<<3)|e;
}
